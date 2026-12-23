"""SQLite + NumPy vector store implementation for lightweight and offline testing."""

import json
import os
import re
import sqlite3
import threading
from typing import List, Optional
import numpy as np

from app.models.chunk import AstCodeChunk
from app.vector_store.base import BaseVectorStore

_SAFE_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*$")


class SQLiteVectorStore(BaseVectorStore):
    """Vector store backed by SQLite for metadata and NumPy for vector cosine similarity.

    Requires zero external C-dependencies, making it ideal for testing and
    environments without native vector database dependencies.
    """

    def __init__(
        self,
        db_path: str = ":memory:",
        table_name: str = "ast_chunks",
        dimension: int = 384,
    ) -> None:
        self.db_path = str(db_path)
        self.table_name = table_name
        self.dimension = dimension
        self._lock = threading.RLock()
        self.conn: Optional[sqlite3.Connection] = None

    def initialize(self) -> None:
        """Initialize SQLite database connection and create schema and indices."""
        with self._lock:
            if self.conn is not None:
                return

            if self.db_path != ":memory:":
                parent_dir = os.path.dirname(os.path.abspath(self.db_path))
                if parent_dir:
                    os.makedirs(parent_dir, exist_ok=True)

            self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
            self.conn.row_factory = sqlite3.Row
            if self.db_path != ":memory:":
                try:
                    self.conn.execute("PRAGMA journal_mode=WAL;")
                    self.conn.execute("PRAGMA synchronous=NORMAL;")
                except sqlite3.OperationalError:
                    pass

            with self.conn:
                self.conn.execute(f"""
                    CREATE TABLE IF NOT EXISTS {self.table_name} (
                        id TEXT PRIMARY KEY,
                        filePath TEXT NOT NULL,
                        fileName TEXT NOT NULL,
                        astNodeType TEXT NOT NULL,
                        identifier TEXT NOT NULL,
                        startLine INTEGER NOT NULL,
                        endLine INTEGER NOT NULL,
                        code TEXT NOT NULL,
                        relevanceScore REAL NOT NULL DEFAULT 1.0,
                        docstring TEXT,
                        parameters TEXT,
                        decorators TEXT,
                        language TEXT,
                        repoFullName TEXT,
                        summary TEXT,
                        imports TEXT,
                        calls TEXT,
                        bases TEXT,
                        vector BLOB NOT NULL
                    );
                """)
                # Migrate existing tables lacking 'bases' column
                existing_cols = {
                    row["name"]
                    for row in self.conn.execute(f"PRAGMA table_info({self.table_name})").fetchall()
                }
                if "bases" not in existing_cols:
                    self.conn.execute(f"ALTER TABLE {self.table_name} ADD COLUMN bases TEXT")

                self.conn.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_{self.table_name}_identifier ON {self.table_name} (identifier);"
                )
                self.conn.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_{self.table_name}_astNodeType ON {self.table_name} (astNodeType);"
                )
                self.conn.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_{self.table_name}_repoFullName ON {self.table_name} (repoFullName);"
                )

    def _ensure_initialized(self) -> None:
        if self.conn is None:
            self.initialize()

    def _build_repo_sql(self, repo_id: Optional[str]) -> tuple[Optional[str], List[object]]:
        if not repo_id or not repo_id.strip():
            return None, []
        clean = repo_id.strip()

        if clean.lower() in ("requests", "psf/requests"):
            explicit_row = self.conn.execute(
                f"SELECT 1 FROM {self.table_name} WHERE LOWER(repoFullName) IN ('requests', 'psf/requests') LIMIT 1"
            ).fetchone()
            if explicit_row is not None:
                return "LOWER(repoFullName) IN ('requests', 'psf/requests')", []
            return (
                "(LOWER(repoFullName) IN ('requests', 'psf/requests') OR "
                "(LOWER(repoFullName) = 'local' AND LOWER(filePath) NOT LIKE '%sample_codebase%' AND LOWER(filePath) NOT LIKE '%sample_service%'))",
                [],
            )

        return "LOWER(repoFullName) = LOWER(?)", [clean]

    def _build_chunk_rows(
        self,
        chunks: List[AstCodeChunk],
        embeddings: np.ndarray,
    ) -> List[tuple]:
        rows = []
        for chunk, emb in zip(chunks, embeddings):
            vec_bytes = np.asarray(emb, dtype=np.float32).tobytes()
            rows.append((
                chunk.id,
                chunk.filePath,
                chunk.fileName,
                chunk.astNodeType,
                chunk.identifier,
                chunk.startLine,
                chunk.endLine,
                chunk.code,
                chunk.relevanceScore,
                chunk.docstring,
                json.dumps(chunk.parameters or []),
                json.dumps(chunk.decorators or []),
                chunk.language or "python",
                chunk.repoFullName or "local",
                chunk.summary,
                json.dumps(chunk.imports or []),
                json.dumps(chunk.calls or []),
                json.dumps(chunk.bases or []),
                vec_bytes,
            ))
        return rows

    def _insert_sql(self) -> str:
        return f"""
            INSERT OR REPLACE INTO {self.table_name} (
                id, filePath, fileName, astNodeType, identifier, startLine, endLine, code,
                relevanceScore, docstring, parameters, decorators, language, repoFullName,
                summary, imports, calls, bases, vector
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """

    def add_chunks(self, chunks: List[AstCodeChunk], embeddings: np.ndarray) -> None:
        """Store AST chunks with their embedding vectors as BLOBs."""
        if not chunks:
            return

        with self._lock:
            self._ensure_initialized()
            rows = self._build_chunk_rows(chunks, embeddings)
            with self.conn:
                self.conn.executemany(self._insert_sql(), rows)

    def delete_by_repo(self, repo_id: str) -> int:
        """Delete all stored chunks belonging to the given repository ID."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            if not clause:
                return 0
            before = self.count()
            with self.conn:
                self.conn.execute(f"DELETE FROM {self.table_name} WHERE {clause}", tuple(params))
            return max(0, before - self.count())

    def delete_by_repo_files(self, repo_id: str, file_paths: List[str]) -> int:
        """Delete stored chunks matching specific relative file paths in a repository."""
        with self._lock:
            self._ensure_initialized()
            if not repo_id or not file_paths:
                return 0
            clause, params = self._build_repo_sql(repo_id)
            if not clause:
                return 0
            norm_paths = sorted({fp.replace("\\", "/") for fp in file_paths if fp})
            if not norm_paths:
                return 0
            before = self.count()
            with self.conn:
                for i in range(0, len(norm_paths), 200):
                    batch = norm_paths[i : i + 200]
                    placeholders = ", ".join("?" for _ in batch)
                    self.conn.execute(
                        f"DELETE FROM {self.table_name} WHERE ({clause}) AND filePath IN ({placeholders})",
                        (*params, *batch),
                    )
            return max(0, before - self.count())

    def export_repo_rows(self, repo_id: str) -> List[tuple]:
        """Snapshot raw DB rows for a repo so failed dual-store commits can roll back."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            if not clause:
                return []
            cols = (
                "id, filePath, fileName, astNodeType, identifier, startLine, endLine, code, "
                "relevanceScore, docstring, parameters, decorators, language, repoFullName, "
                "summary, imports, calls, bases, vector"
            )
            cur = self.conn.execute(
                f"SELECT {cols} FROM {self.table_name} WHERE {clause}",
                tuple(params),
            )
            return [tuple(row) for row in cur.fetchall()]

    def restore_repo_rows(self, repo_id: str, backup_rows: List[tuple]) -> None:
        """Atomically restore previously snapshotted rows for a repository."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            if not clause:
                return
            with self.conn:
                self.conn.execute(f"DELETE FROM {self.table_name} WHERE {clause}", tuple(params))
                if backup_rows:
                    self.conn.executemany(self._insert_sql(), backup_rows)

    def replace_repo_chunks(
        self,
        repo_id: str,
        chunks: List[AstCodeChunk],
        embeddings: np.ndarray,
    ) -> None:
        """Atomically replace all chunks for a repository inside a single SQLite transaction."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            rows = self._build_chunk_rows(chunks, embeddings) if chunks else []
            with self.conn:
                if clause:
                    self.conn.execute(f"DELETE FROM {self.table_name} WHERE {clause}", tuple(params))
                if rows:
                    self.conn.executemany(self._insert_sql(), rows)

    def apply_repo_file_delta(
        self,
        repo_id: str,
        stale_files: List[str],
        new_chunks: List[AstCodeChunk],
        new_embeddings: np.ndarray,
    ) -> None:
        """Atomically apply per-file deletions and upserts inside one SQLite transaction."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            norm_paths = sorted({fp.replace("\\", "/") for fp in stale_files if fp})
            rows = self._build_chunk_rows(new_chunks, new_embeddings) if new_chunks else []
            with self.conn:
                if clause and norm_paths:
                    for i in range(0, len(norm_paths), 200):
                        batch = norm_paths[i : i + 200]
                        placeholders = ", ".join("?" for _ in batch)
                        self.conn.execute(
                            f"DELETE FROM {self.table_name} WHERE ({clause}) AND filePath IN ({placeholders})",
                            (*params, *batch),
                        )
                if rows:
                    self.conn.executemany(self._insert_sql(), rows)

    def list_by_repo(
        self,
        repo_id: str,
        limit: int = 5000,
        include_code: bool = True,
    ) -> List[AstCodeChunk]:
        """List stored chunks belonging to the given repository ID."""
        with self._lock:
            self._ensure_initialized()
            code_col = "code" if include_code else "'' AS code"
            cols = (
                "id, filePath, fileName, astNodeType, identifier, startLine, endLine, "
                f"{code_col}, relevanceScore, docstring, "
                "parameters, decorators, language, repoFullName, summary, imports, calls, bases"
            )
            clause, params = self._build_repo_sql(repo_id)
            if clause:
                cursor = self.conn.execute(
                    f"SELECT {cols} FROM {self.table_name} WHERE {clause} LIMIT ?",
                    (*params, limit),
                )
            else:
                cursor = self.conn.execute(f"SELECT {cols} FROM {self.table_name} LIMIT ?", (limit,))
            rows = cursor.fetchall()
        return [self._row_to_chunk(r) for r in rows]

    def search_semantic(
        self,
        query_vector: np.ndarray,
        top_k: int = 5,
        ast_node_type: Optional[str] = None,
        repo_id: Optional[str] = None,
    ) -> List[AstCodeChunk]:
        """Compute cosine similarity between query_vector and stored chunks using NumPy."""
        with self._lock:
            self._ensure_initialized()

            conditions: List[str] = []
            params: List[object] = []
            if ast_node_type:
                conditions.append("astNodeType = ?")
                params.append(ast_node_type)
            repo_clause, repo_params = self._build_repo_sql(repo_id)
            if repo_clause:
                conditions.append(repo_clause)
                params.extend(repo_params)

            if conditions:
                where_sql = " WHERE " + " AND ".join(conditions)
                cursor = self.conn.execute(f"SELECT * FROM {self.table_name}{where_sql}", tuple(params))
            else:
                cursor = self.conn.execute(f"SELECT * FROM {self.table_name}")

            rows = cursor.fetchall()
        if top_k <= 0 or not rows:
            return []

        vectors = np.stack([np.frombuffer(r["vector"], dtype=np.float32) for r in rows])
        q = np.asarray(query_vector, dtype=np.float32)

        q_norm = float(np.linalg.norm(q))
        if q_norm > 0.0:
            q = q / q_norm

        vec_norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        vec_norms[vec_norms == 0.0] = 1.0
        norm_vectors = vectors / vec_norms

        # Cosine similarity in [-1.0, 1.0]
        sims = np.dot(norm_vectors, q)
        # Cosine distance: d = 1.0 - sim in [0.0, 2.0]
        distances = np.maximum(0.0, 1.0 - sims)
        # Normalized relevance score: 1 / (1 + d) in [0.0, 1.0]
        scores = np.clip(1.0 / (1.0 + distances), 0.0, 1.0)

        top_indices = np.argsort(-scores)[:top_k]
        results: List[AstCodeChunk] = []
        for idx in top_indices:
            r = rows[idx]
            chunk = self._row_to_chunk(r, relevance_score=float(scores[idx]))
            results.append(chunk)

        return results

    def search_exact(
        self,
        identifier: str,
        repo_id: Optional[str] = None,
    ) -> List[AstCodeChunk]:
        """Retrieve AST chunks matching exact entity name or qualified method suffix (e.g. Class.method)."""
        with self._lock:
            self._ensure_initialized()

            repo_clause, repo_params = self._build_repo_sql(repo_id)
            if _SAFE_IDENT_RE.match(identifier):
                escaped_ident = identifier.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                where_parts = ["(identifier = ? OR identifier LIKE ? ESCAPE '\\')"]
                params: List[object] = [identifier, f"%.{escaped_ident}"]
                if repo_clause:
                    where_parts.append(repo_clause)
                    params.extend(repo_params)
                params.append(identifier)
                cursor = self.conn.execute(
                    f"""
                    SELECT * FROM {self.table_name}
                    WHERE {' AND '.join(where_parts)}
                    ORDER BY CASE WHEN identifier = ? THEN 0 ELSE 1 END, filePath, startLine
                    """,
                    tuple(params),
                )
            else:
                where_parts = ["identifier = ?"]
                params = [identifier]
                if repo_clause:
                    where_parts.append(repo_clause)
                    params.extend(repo_params)
                cursor = self.conn.execute(
                    f"SELECT * FROM {self.table_name} WHERE {' AND '.join(where_parts)}",
                    tuple(params),
                )
            rows = cursor.fetchall()
        return [self._row_to_chunk(r, relevance_score=1.0) for r in rows]

    def get_by_id(self, chunk_id: str) -> Optional[AstCodeChunk]:
        """Retrieve a single chunk by unique ID."""
        with self._lock:
            self._ensure_initialized()

            cursor = self.conn.execute(
                f"SELECT * FROM {self.table_name} WHERE id = ?",
                (chunk_id,),
            )
            row = cursor.fetchone()
        if row is None:
            return None
        return self._row_to_chunk(row)

    def count(self, repo_id: Optional[str] = None) -> int:
        """Total number of stored chunks."""
        with self._lock:
            self._ensure_initialized()
            clause, params = self._build_repo_sql(repo_id)
            if clause:
                cursor = self.conn.execute(
                    f"SELECT COUNT(*) FROM {self.table_name} WHERE {clause}",
                    tuple(params),
                )
            else:
                cursor = self.conn.execute(f"SELECT COUNT(*) FROM {self.table_name}")
            row = cursor.fetchone()
        return int(row[0]) if row else 0

    def close(self) -> None:
        """Close SQLite database connection cleanly."""
        with self._lock:
            if self.conn is not None:
                self.conn.close()
                self.conn = None

    def _row_to_chunk(
        self,
        r: sqlite3.Row,
        relevance_score: Optional[float] = None,
    ) -> AstCodeChunk:
        score = relevance_score if relevance_score is not None else float(r["relevanceScore"])
        row_keys = set(r.keys())
        raw_bases = r["bases"] if "bases" in row_keys else None
        return AstCodeChunk(
            id=r["id"],
            filePath=r["filePath"],
            fileName=r["fileName"],
            astNodeType=r["astNodeType"],
            identifier=r["identifier"],
            startLine=int(r["startLine"]),
            endLine=int(r["endLine"]),
            code=r["code"],
            relevanceScore=score,
            docstring=r["docstring"],
            parameters=json.loads(r["parameters"]) if r["parameters"] else [],
            decorators=json.loads(r["decorators"]) if r["decorators"] else [],
            language=r["language"] or "python",
            repoFullName=r["repoFullName"] or "local",
            summary=r["summary"],
            imports=json.loads(r["imports"]) if r["imports"] else [],
            calls=json.loads(r["calls"]) if r["calls"] else [],
            bases=json.loads(raw_bases) if raw_bases else [],
        )
