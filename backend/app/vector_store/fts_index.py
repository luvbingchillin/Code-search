"""Embedded SQLite FTS5 inverted & exact/regex code search index."""

import hashlib
import json
import os
import re
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from app.models.chunk import AstCodeChunk, MatchLinePreview

STRATA_GRAPH_SCHEMA_VERSION = "v2"


_CAMEL_RE = re.compile(r"([a-z0-9])([A-Z])")
_TOKEN_RE = re.compile(r"[A-Za-z0-9_]+")


def normalize_code_tokens(text: str) -> str:
    """Split camelCase and snake_case tokens into searchable whitespace-separated terms."""
    if not text:
        return ""
    spaced = _CAMEL_RE.sub(r"\1 \2", text)
    raw = _TOKEN_RE.findall(spaced)
    out: List[str] = []
    for tok in raw:
        low = tok.lower()
        out.append(low)
        if "_" in low:
            parts = [p for p in low.split("_") if p]
            if len(parts) > 1:
                out.extend(parts)
    return " ".join(out)


def extract_match_line_previews(
    chunk: AstCodeChunk,
    patterns: Sequence[re.Pattern[str]],
    max_lines: int = 3,
) -> List[MatchLinePreview]:
    """Find matched source lines inside chunk.code along with character highlight spans."""
    if not chunk.code or not patterns:
        return []

    previews: List[MatchLinePreview] = []
    base_line = max(1, int(chunk.startLine))
    for offset, raw_line in enumerate(chunk.code.splitlines()):
        spans: List[List[int]] = []
        trimmed_line = raw_line[:240]
        for pat in patterns:
            for match in pat.finditer(trimmed_line):
                s, e = match.span()
                if e > s:
                    spans.append([s, e])
                if len(spans) >= 8:
                    break
            if len(spans) >= 8:
                break

        if spans:
            spans.sort(key=lambda pair: pair[0])
            merged: List[List[int]] = []
            for s, e in spans:
                if merged and s <= merged[-1][1]:
                    merged[-1][1] = max(merged[-1][1], e)
                else:
                    merged.append([s, e])
            previews.append(
                MatchLinePreview(
                    lineNumber=base_line + offset,
                    lineText=trimmed_line,
                    matchSpans=merged,
                )
            )
            if len(previews) >= max_lines:
                break

    return previews


def _sanitize_fts_terms(query: str) -> str:
    """Convert raw user query into safe FTS5 MATCH expression."""
    tokens = normalize_code_tokens(query).split()
    cleaned: List[str] = []
    seen = set()
    for tok in tokens:
        safe = re.sub(r"[^a-z0-9_]", "", tok)
        if len(safe) < 2 or safe in seen:
            continue
        seen.add(safe)
        # Prefix matching helps partial symbol lookups like "prep" -> "prepare"
        cleaned.append(f'"{safe}"*' if len(safe) >= 3 else f'"{safe}"')
        if len(cleaned) >= 12:
            break
    if not cleaned:
        return ""
    if len(cleaned) == 1:
        return cleaned[0]
    return " OR ".join(cleaned)


class SQLiteFTSIndex:
    """SQLite FTS5 + full-text chunk store backing BM25, literal substring, and regex retrieval."""

    def __init__(self, db_path: str = ":memory:") -> None:
        self.db_path = str(db_path)
        self._lock = threading.Lock()
        self._conn: Optional[sqlite3.Connection] = None
        self._fts5_available: Optional[bool] = None

    def _ensure_initialized(self) -> sqlite3.Connection:
        with self._lock:
            if self._conn is not None:
                return self._conn

            if self.db_path != ":memory:":
                os.makedirs(os.path.dirname(os.path.abspath(self.db_path)), exist_ok=True)
            conn = sqlite3.connect(self.db_path, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            if self.db_path != ":memory:":
                try:
                    conn.execute("PRAGMA journal_mode=WAL;")
                    conn.execute("PRAGMA synchronous=NORMAL;")
                except sqlite3.OperationalError:
                    pass

            conn.execute("""
                CREATE TABLE IF NOT EXISTS fts_chunks (
                    id TEXT PRIMARY KEY,
                    filePath TEXT NOT NULL,
                    fileName TEXT NOT NULL,
                    astNodeType TEXT NOT NULL,
                    identifier TEXT NOT NULL,
                    startLine INTEGER NOT NULL,
                    endLine INTEGER NOT NULL,
                    code TEXT NOT NULL,
                    docstring TEXT,
                    parameters TEXT,
                    decorators TEXT,
                    language TEXT,
                    repoFullName TEXT,
                    summary TEXT,
                    imports TEXT,
                    calls TEXT,
                    bases TEXT,
                    splitTokens TEXT
                );
            """)
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_fts_chunks_repo ON fts_chunks (repoFullName);"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_fts_chunks_lang ON fts_chunks (language);"
            )
            conn.execute("""
                CREATE TABLE IF NOT EXISTS repo_file_hashes (
                    repo_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    PRIMARY KEY (repo_id, file_path)
                );
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS repo_strata_cache (
                    repo_id TEXT PRIMARY KEY,
                    fingerprint TEXT NOT NULL,
                    graph_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
            """)

            try:
                conn.execute("""
                    CREATE VIRTUAL TABLE IF NOT EXISTS fts_chunks_idx USING fts5(
                        chunk_id UNINDEXED,
                        repoFullName UNINDEXED,
                        filePath,
                        identifier,
                        docstring,
                        code,
                        splitTokens,
                        tokenize="unicode61 tokenchars '_'"
                    );
                """)
                self._fts5_available = True
            except sqlite3.OperationalError:
                self._fts5_available = False

            conn.commit()
            self._conn = conn
            return conn

    def count(self) -> int:
        conn = self._ensure_initialized()
        with self._lock:
            row = conn.execute("SELECT COUNT(*) FROM fts_chunks").fetchone()
            return int(row[0]) if row else 0

    def ensure_synced_from_store(self, vector_store) -> None:
        """Lazily backfill FTS5 if the backing vector store has indexed chunks missing from FTS5."""
        if vector_store is None:
            return
        try:
            vs_count = int(vector_store.count())
        except Exception:
            vs_count = 0
        if vs_count <= 0 or self.count() >= vs_count:
            return
        try:
            chunks = vector_store.list_by_repo("", limit=max(50000, vs_count + 10))
            if chunks:
                self.upsert_chunks(chunks)
        except Exception:
            pass

    def _insert_chunk_payloads_unlocked(
        self,
        conn: sqlite3.Connection,
        chunks: Sequence[AstCodeChunk],
    ) -> None:
        if not chunks:
            return
        ids = [c.id for c in chunks]
        for i in range(0, len(ids), 200):
            batch_ids = ids[i : i + 200]
            placeholders = ", ".join("?" for _ in batch_ids)
            conn.execute(f"DELETE FROM fts_chunks WHERE id IN ({placeholders})", tuple(batch_ids))
            if self._fts5_available:
                conn.execute(
                    f"DELETE FROM fts_chunks_idx WHERE chunk_id IN ({placeholders})",
                    tuple(batch_ids),
                )

        row_payloads = []
        fts_payloads = []
        for c in chunks:
            split_toks = normalize_code_tokens(
                " ".join([
                    c.identifier or "",
                    c.filePath or "",
                    (c.docstring or "")[:400],
                    c.code or "",
                ])
            )
            repo_name = c.repoFullName or "local"
            lang = (c.language or "python").lower()
            row_payloads.append((
                c.id,
                c.filePath,
                c.fileName,
                c.astNodeType,
                c.identifier,
                int(c.startLine),
                int(c.endLine),
                c.code or "",
                c.docstring,
                json.dumps(c.parameters or []),
                json.dumps(c.decorators or []),
                lang,
                repo_name,
                c.summary,
                json.dumps(c.imports or []),
                json.dumps(c.calls or []),
                json.dumps(c.bases or []),
                split_toks,
            ))
            if self._fts5_available:
                fts_payloads.append((
                    c.id,
                    repo_name,
                    c.filePath,
                    c.identifier,
                    c.docstring or "",
                    c.code or "",
                    split_toks,
                ))

        conn.executemany(
            """
            INSERT OR REPLACE INTO fts_chunks (
                id, filePath, fileName, astNodeType, identifier,
                startLine, endLine, code, docstring, parameters,
                decorators, language, repoFullName, summary, imports,
                calls, bases, splitTokens
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            row_payloads,
        )
        if self._fts5_available and fts_payloads:
            conn.executemany(
                """
                INSERT INTO fts_chunks_idx (
                    chunk_id, repoFullName, filePath, identifier, docstring, code, splitTokens
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                fts_payloads,
            )

    def _set_file_hashes_unlocked(
        self,
        conn: sqlite3.Connection,
        repo_id: str,
        file_hashes: dict[str, str],
    ) -> None:
        clean = repo_id.strip().lower()
        conn.execute("DELETE FROM repo_file_hashes WHERE LOWER(repo_id) = ?", (clean,))
        if file_hashes:
            conn.executemany(
                "INSERT OR REPLACE INTO repo_file_hashes (repo_id, file_path, sha256) VALUES (?, ?, ?)",
                [(clean, fp.replace("\\", "/"), sha) for fp, sha in file_hashes.items()],
            )

    def get_repo_file_hashes(self, repo_id: str) -> dict[str, str]:
        if not repo_id or not repo_id.strip():
            return {}
        conn = self._ensure_initialized()
        clean = repo_id.strip().lower()
        with self._lock:
            rows = conn.execute(
                "SELECT file_path, sha256 FROM repo_file_hashes WHERE LOWER(repo_id) = ?",
                (clean,),
            ).fetchall()
        return {str(r["file_path"]): str(r["sha256"]) for r in rows}

    def upsert_chunks(self, chunks: Sequence[AstCodeChunk]) -> None:
        if not chunks:
            return
        conn = self._ensure_initialized()
        with self._lock:
            try:
                self._insert_chunk_payloads_unlocked(conn, chunks)
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def replace_repo_chunks(
        self,
        repo_id: str,
        chunks: Sequence[AstCodeChunk],
        file_hashes: Optional[dict[str, str]] = None,
    ) -> None:
        """Atomically replace all FTS5 rows (and optional file hashes) for a repository."""
        if not repo_id or not repo_id.strip():
            return
        conn = self._ensure_initialized()
        clean = repo_id.strip().lower()
        with self._lock:
            try:
                if clean in ("requests", "psf/requests"):
                    where = "LOWER(repoFullName) IN ('requests', 'psf/requests') OR (LOWER(repoFullName) = 'local' AND LOWER(filePath) NOT LIKE '%sample_codebase%')"
                    params: Tuple[object, ...] = ()
                else:
                    where = "LOWER(repoFullName) = ?"
                    params = (clean,)
                conn.execute(f"DELETE FROM fts_chunks WHERE {where}", params)
                if self._fts5_available:
                    conn.execute(
                        "DELETE FROM fts_chunks_idx WHERE chunk_id NOT IN (SELECT id FROM fts_chunks)"
                    )
                if chunks:
                    self._insert_chunk_payloads_unlocked(conn, chunks)
                if file_hashes is not None:
                    self._set_file_hashes_unlocked(conn, repo_id, file_hashes)
                conn.execute("DELETE FROM repo_strata_cache WHERE LOWER(repo_id) = ?", (clean,))
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def apply_repo_file_delta(
        self,
        repo_id: str,
        stale_files: Sequence[str],
        updated_chunks: Sequence[AstCodeChunk],
        file_hashes: Optional[dict[str, str]] = None,
    ) -> None:
        """Atomically delete stale file rows, upsert changed chunks, and persist file hashes."""
        if not repo_id or not repo_id.strip():
            return
        conn = self._ensure_initialized()
        clean = repo_id.strip().lower()
        norm_stale = sorted({fp.replace("\\", "/") for fp in stale_files if fp})
        with self._lock:
            try:
                if norm_stale:
                    if clean in ("requests", "psf/requests"):
                        repo_where = "(LOWER(repoFullName) IN ('requests', 'psf/requests') OR (LOWER(repoFullName) = 'local' AND LOWER(filePath) NOT LIKE '%sample_codebase%'))"
                        repo_params: Tuple[object, ...] = ()
                    else:
                        repo_where = "LOWER(repoFullName) = ?"
                        repo_params = (clean,)
                    for i in range(0, len(norm_stale), 200):
                        batch = norm_stale[i : i + 200]
                        placeholders = ", ".join("?" for _ in batch)
                        conn.execute(
                            f"DELETE FROM fts_chunks WHERE {repo_where} AND filePath IN ({placeholders})",
                            (*repo_params, *batch),
                        )
                    if self._fts5_available:
                        conn.execute(
                            "DELETE FROM fts_chunks_idx WHERE chunk_id NOT IN (SELECT id FROM fts_chunks)"
                        )
                if updated_chunks:
                    self._insert_chunk_payloads_unlocked(conn, updated_chunks)
                if file_hashes is not None:
                    self._set_file_hashes_unlocked(conn, repo_id, file_hashes)
                conn.execute("DELETE FROM repo_strata_cache WHERE LOWER(repo_id) = ?", (clean,))
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def delete_by_repo(self, repo_id: str) -> None:
        if not repo_id or not repo_id.strip():
            return
        conn = self._ensure_initialized()
        clean = repo_id.strip().lower()
        with self._lock:
            if clean in ("requests", "psf/requests"):
                where = "LOWER(repoFullName) IN ('requests', 'psf/requests') OR (LOWER(repoFullName) = 'local' AND LOWER(filePath) NOT LIKE '%sample_codebase%')"
                params: Tuple[object, ...] = ()
            else:
                where = "LOWER(repoFullName) = ?"
                params = (clean,)
            conn.execute(f"DELETE FROM fts_chunks WHERE {where}", params)
            conn.execute("DELETE FROM repo_file_hashes WHERE LOWER(repo_id) = ?", (clean,))
            conn.execute("DELETE FROM repo_strata_cache WHERE LOWER(repo_id) = ?", (clean,))
            if self._fts5_available:
                conn.execute(
                    f"DELETE FROM fts_chunks_idx WHERE chunk_id NOT IN (SELECT id FROM fts_chunks)"
                )
            conn.commit()

    def _build_filter_sql(
        self,
        *,
        repo_ids: Optional[Sequence[str]] = None,
        ast_node_type: Optional[str] = None,
        language: Optional[str] = None,
        file_path: Optional[str] = None,
        exclude_paths: Optional[Sequence[str]] = None,
        table_alias: str = "c",
    ) -> Tuple[str, List[object]]:
        clauses: List[str] = []
        params: List[object] = []

        if repo_ids:
            repo_subclauses: List[str] = []
            for rid in repo_ids:
                clean = rid.strip().lower()
                if not clean or clean in ("__all__", "*"):
                    repo_subclauses = []
                    break
                if clean in ("requests", "psf/requests"):
                    repo_subclauses.append(
                        f"(LOWER({table_alias}.repoFullName) IN ('requests', 'psf/requests') OR "
                        f"(LOWER({table_alias}.repoFullName) = 'local' AND LOWER({table_alias}.filePath) NOT LIKE '%sample_codebase%' AND LOWER({table_alias}.filePath) NOT LIKE '%sample_service%'))"
                    )
                else:
                    repo_subclauses.append(f"LOWER({table_alias}.repoFullName) = ?")
                    params.append(clean)
            if repo_subclauses:
                clauses.append("(" + " OR ".join(repo_subclauses) + ")")

        if ast_node_type:
            clauses.append(f"{table_alias}.astNodeType = ?")
            params.append(ast_node_type)

        if language:
            clauses.append(f"LOWER({table_alias}.language) = ?")
            params.append(language.strip().lower())

        if file_path:
            norm = file_path.replace("\\", "/").strip().lower().rstrip("/")
            escaped_norm = norm.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            basename = norm.split("/")[-1]
            slug_base = basename.replace(" ", "-")
            clauses.append(
                f"(LOWER({table_alias}.filePath) LIKE ? ESCAPE '\\' OR LOWER({table_alias}.fileName) = ? OR LOWER({table_alias}.repoFullName) IN (?, ?))"
            )
            params.extend([f"%{escaped_norm}%", basename, basename, slug_base])

        if exclude_paths:
            for ex in exclude_paths:
                norm_ex = ex.replace("\\", "/").strip().lower()
                if norm_ex:
                    escaped_ex = norm_ex.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                    clauses.append(f"LOWER({table_alias}.filePath) NOT LIKE ? ESCAPE '\\'")
                    params.append(f"%{escaped_ex}%")

        if not clauses:
            return "", []
        return " AND ".join(clauses), params

    def _row_to_chunk(self, r: sqlite3.Row, score: float = 0.0, match_kind: Optional[str] = None) -> AstCodeChunk:
        return AstCodeChunk(
            id=r["id"],
            filePath=r["filePath"],
            fileName=r["fileName"],
            astNodeType=r["astNodeType"],
            identifier=r["identifier"],
            startLine=int(r["startLine"]),
            endLine=int(r["endLine"]),
            code=r["code"],
            relevanceScore=float(max(0.0, min(1.0, score))),
            docstring=r["docstring"],
            parameters=json.loads(r["parameters"]) if r["parameters"] else [],
            decorators=json.loads(r["decorators"]) if r["decorators"] else [],
            language=r["language"] or "python",
            repoFullName=r["repoFullName"] or "local",
            summary=r["summary"],
            imports=json.loads(r["imports"]) if r["imports"] else [],
            calls=json.loads(r["calls"]) if r["calls"] else [],
            bases=json.loads(r["bases"]) if r["bases"] else [],
            matchKind=match_kind,
        )

    def search_bm25(
        self,
        query: str,
        top_k: int = 50,
        *,
        repo_ids: Optional[Sequence[str]] = None,
        ast_node_type: Optional[str] = None,
        language: Optional[str] = None,
        file_path: Optional[str] = None,
        exclude_paths: Optional[Sequence[str]] = None,
    ) -> List[AstCodeChunk]:
        """Run BM25 full-text search across indexed chunks using SQLite FTS5."""
        conn = self._ensure_initialized()
        match_expr = _sanitize_fts_terms(query)
        if not match_expr or not self._fts5_available:
            return []

        filter_sql, filter_params = self._build_filter_sql(
            repo_ids=repo_ids,
            ast_node_type=ast_node_type,
            language=language,
            file_path=file_path,
            exclude_paths=exclude_paths,
            table_alias="c",
        )
        where_extra = f" AND {filter_sql}" if filter_sql else ""

        sql = f"""
            SELECT c.*, bm25(fts_chunks_idx, 0.0, 0.0, 1.5, 4.0, 1.5, 1.2, 2.0) AS rank_score
            FROM fts_chunks_idx
            JOIN fts_chunks c ON c.id = fts_chunks_idx.chunk_id
            WHERE fts_chunks_idx MATCH ?{where_extra}
            ORDER BY rank_score ASC
            LIMIT ?
        """
        with self._lock:
            try:
                rows = conn.execute(sql, (match_expr, *filter_params, int(top_k))).fetchall()
            except sqlite3.OperationalError:
                return []

        results: List[AstCodeChunk] = []
        for idx, r in enumerate(rows):
            # bm25() in SQLite is negative (more negative = better match)
            raw_bm25 = -float(r["rank_score"])
            norm_score = max(0.25, min(0.99, 0.45 + 0.54 * (raw_bm25 / (raw_bm25 + 4.0)) if raw_bm25 > 0 else 0.35))
            results.append(self._row_to_chunk(r, score=norm_score, match_kind="fts"))
        return results

    def search_exact_or_regex(
        self,
        pattern: str,
        *,
        is_regex: bool = False,
        case_sensitive: bool = False,
        top_k: int = 50,
        repo_ids: Optional[Sequence[str]] = None,
        ast_node_type: Optional[str] = None,
        language: Optional[str] = None,
        file_path: Optional[str] = None,
        exclude_paths: Optional[Sequence[str]] = None,
    ) -> List[AstCodeChunk]:
        """Run exact literal substring or Python regex scan across indexed chunks."""
        clean_pattern = pattern.strip()
        if not clean_pattern:
            return []

        flags = 0 if case_sensitive else re.IGNORECASE
        try:
            compiled = re.compile(clean_pattern if is_regex else re.escape(clean_pattern), flags)
        except re.error:
            return []

        conn = self._ensure_initialized()
        filter_sql, filter_params = self._build_filter_sql(
            repo_ids=repo_ids,
            ast_node_type=ast_node_type,
            language=language,
            file_path=file_path,
            exclude_paths=exclude_paths,
            table_alias="c",
        )
        where_clauses: List[str] = []
        params: List[object] = []

        if filter_sql:
            where_clauses.append(filter_sql)
            params.extend(filter_params)

        if not is_regex and len(clean_pattern) <= 120:
            # Fast escaped SQL LIKE pre-filter before exact regex verification + line highlight extraction
            escaped_like = (
                clean_pattern.replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_")
            )
            like_val = f"%{escaped_like}%"
            where_clauses.append(
                "(c.code LIKE ? ESCAPE '\\' OR c.identifier LIKE ? ESCAPE '\\' OR COALESCE(c.docstring, '') LIKE ? ESCAPE '\\' OR c.filePath LIKE ? ESCAPE '\\')"
            )
            params.extend([like_val, like_val, like_val, like_val])

        where_str = f" WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        # Paginate through rows under a bounded wall-clock budget so large repos (>2,000 chunks)
        # do not silently drop valid regex matches while still protecting against runaway scans.
        batch_size = 1000
        max_scan_rows = max(top_k * 50, 20000)
        max_scan_seconds = 1.5
        started = time.monotonic()

        matched_chunks: List[AstCodeChunk] = []
        clean_low = clean_pattern.lower()
        offset = 0
        scanned = 0
        # Collect enough candidates to satisfy fair multi-repo interleaving when needed
        target_candidates = max(top_k * 4, 40) if (repo_ids and len(repo_ids) > 1) else max(top_k * 2, 20)

        while scanned < max_scan_rows:
            if time.monotonic() - started > max_scan_seconds:
                break
            sql = f"SELECT * FROM fts_chunks c{where_str} LIMIT ? OFFSET ?"
            with self._lock:
                try:
                    rows = conn.execute(sql, (*params, batch_size, offset)).fetchall()
                except sqlite3.OperationalError:
                    return []
            if not rows:
                break
            offset += len(rows)
            scanned += len(rows)

            for r in rows:
                if time.monotonic() - started > max_scan_seconds:
                    break
                code_val = r["code"] or ""
                ident_val = r["identifier"] or ""
                doc_val = r["docstring"] or ""
                if compiled.search(code_val) or compiled.search(ident_val) or compiled.search(doc_val):
                    path_low = (r["filePath"] or "").replace("\\", "/").lower()
                    fname_low = (r["fileName"] or "").lower()
                    lang_low = (r["language"] or "").lower()
                    is_changelog = any(k in fname_low for k in ("changelog", "changes", "history"))
                    is_doc = lang_low in ("markdown", "mdx") or path_low.startswith("docs/") or "/docs/" in path_low

                    if not is_regex and ident_val.lower() == clean_low:
                        score = 0.99
                    elif compiled.search(ident_val):
                        score = 0.95
                    else:
                        score = 0.88

                    if is_changelog:
                        score = max(0.35, score - 0.28)
                    elif is_doc:
                        score = max(0.45, score - 0.14)

                    chunk = self._row_to_chunk(
                        r,
                        score=score,
                        match_kind="regex" if is_regex else "exact",
                    )
                    chunk.matchLines = extract_match_line_previews(chunk, [compiled])
                    matched_chunks.append(chunk)

            if len(rows) < batch_size:
                break
            if len(matched_chunks) >= target_candidates and not (repo_ids and len(repo_ids) > 1):
                break

        matched_chunks.sort(key=lambda c: c.relevanceScore, reverse=True)

        # Fair round-robin interleaving across repos when querying a multi-repo Group so
        # one large repository cannot starve other member repos on common terms.
        if repo_ids and len(repo_ids) > 1 and len(matched_chunks) > top_k:
            by_repo: Dict[str, List[AstCodeChunk]] = {}
            for c in matched_chunks:
                key = (c.repoFullName or "local").lower()
                by_repo.setdefault(key, []).append(c)
            if len(by_repo) > 1:
                interleaved: List[AstCodeChunk] = []
                buckets = list(by_repo.values())
                idx = 0
                while len(interleaved) < top_k:
                    added_any = False
                    for b in buckets:
                        if idx < len(b):
                            interleaved.append(b[idx])
                            added_any = True
                            if len(interleaved) >= top_k:
                                break
                    if not added_any:
                        break
                    idx += 1
                return interleaved

        return matched_chunks[:top_k]

    def compute_repo_fingerprint(self, repo_id: str, extra_salt: str = "") -> str:
        """Compute deterministic SHA-256 fingerprint for a repo's indexed file hashes + schema version."""
        clean = (repo_id or "").strip().lower()
        hashes = self.get_repo_file_hashes(clean)
        digest = hashlib.sha256()
        digest.update(STRATA_GRAPH_SCHEMA_VERSION.encode("utf-8"))
        digest.update(b"|")
        digest.update(clean.encode("utf-8"))
        digest.update(b"|")
        digest.update(str(extra_salt).encode("utf-8"))
        for fp, sha in sorted(hashes.items()):
            digest.update(b"\n")
            digest.update(fp.encode("utf-8"))
            digest.update(b":")
            digest.update(sha.encode("utf-8"))
        return digest.hexdigest()

    def get_strata_cache(self, repo_id: str, fingerprint: str) -> Optional[str]:
        """Return cached StrataGraphResponse JSON if the fingerprint matches, else None."""
        clean = (repo_id or "").strip().lower()
        if not clean or not fingerprint:
            return None
        conn = self._ensure_initialized()
        with self._lock:
            row = conn.execute(
                "SELECT graph_json FROM repo_strata_cache WHERE LOWER(repo_id) = ? AND fingerprint = ?",
                (clean, fingerprint),
            ).fetchone()
        return str(row["graph_json"]) if row else None

    def set_strata_cache(self, repo_id: str, fingerprint: str, graph_json: str) -> None:
        """Persist serialized StrataGraphResponse JSON keyed by repo_id and content fingerprint."""
        clean = (repo_id or "").strip().lower()
        if not clean or not fingerprint or not graph_json:
            return
        conn = self._ensure_initialized()
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            conn.execute(
                """
                INSERT INTO repo_strata_cache (repo_id, fingerprint, graph_json, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(repo_id) DO UPDATE SET
                    fingerprint = excluded.fingerprint,
                    graph_json = excluded.graph_json,
                    updated_at = excluded.updated_at
                """,
                (clean, fingerprint, graph_json, now_iso),
            )
            conn.commit()

    def invalidate_strata_cache(self, repo_id: Optional[str] = None) -> None:
        """Delete cached strata graph JSON for one repo or all repos."""
        conn = self._ensure_initialized()
        with self._lock:
            if repo_id and repo_id.strip():
                conn.execute(
                    "DELETE FROM repo_strata_cache WHERE LOWER(repo_id) = ?",
                    (repo_id.strip().lower(),),
                )
            else:
                conn.execute("DELETE FROM repo_strata_cache")
            conn.commit()

    def close(self) -> None:
        """Close the underlying SQLite FTS5 connection cleanly."""
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None
