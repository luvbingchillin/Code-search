"""Vector ingestion service coordinating AST scanning, incremental hashing, embedding, and atomic storage."""

import hashlib
import logging
import os
import threading
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple, Union
import numpy as np

from app.core.embedding import BaseEmbeddingModel
from app.models.chunk import AstCodeChunk
from app.parser.scanner import CodebaseScanner
from app.vector_store.base import BaseVectorStore

logger = logging.getLogger(__name__)
_DUAL_STORE_WRITE_LOCK = threading.RLock()


def compute_file_sha256(file_path: Union[str, Path]) -> str:
    """Compute hex SHA-256 digest of a source file in streaming 64 KiB chunks."""
    h = hashlib.sha256()
    with open(file_path, "rb") as fh:
        while True:
            buf = fh.read(65536)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest()


class VectorIngestionService:
    """Coordinates AST extraction, incremental file-hash diffing, embedding, and atomic dual-store sync."""

    def __init__(
        self,
        embedder: BaseEmbeddingModel,
        vector_store: BaseVectorStore,
        scanner: Optional[CodebaseScanner] = None,
        batch_size: int = 64,
        fts_index=None,
    ) -> None:
        self.embedder = embedder
        self.vector_store = vector_store
        self.scanner = scanner or CodebaseScanner()
        self.batch_size = max(1, batch_size)
        self.fts_index = fts_index
        self._file_hashes_fallback: Dict[str, Dict[str, str]] = {}

    def get_repo_file_hashes(self, repo_id: str) -> Dict[str, str]:
        if not repo_id:
            return {}
        key = repo_id.strip().lower()
        if self.fts_index is not None and hasattr(self.fts_index, "get_repo_file_hashes"):
            try:
                stored = self.fts_index.get_repo_file_hashes(repo_id)
                if stored:
                    return stored
            except Exception:
                pass
        return dict(self._file_hashes_fallback.get(key, {}))

    def clear_repo_hashes(self, repo_id: str) -> None:
        if not repo_id:
            return
        self._file_hashes_fallback.pop(repo_id.strip().lower(), None)

    def _capture_vector_rollback(self, repo_id: Optional[str]) -> Tuple[Optional[int], Optional[List[tuple]]]:
        """Capture a vector-store rollback token (LanceDB MVCC version or SQLite row snapshot)."""
        snap_version: Optional[int] = None
        if hasattr(self.vector_store, "get_snapshot_version"):
            try:
                snap_version = self.vector_store.get_snapshot_version()
            except Exception:
                snap_version = None
        if snap_version is not None:
            return snap_version, None

        backup_rows: Optional[List[tuple]] = None
        if repo_id and hasattr(self.vector_store, "export_repo_rows"):
            try:
                backup_rows = self.vector_store.export_repo_rows(repo_id)  # type: ignore[attr-defined]
            except Exception:
                backup_rows = None
        return None, backup_rows

    def _rollback_vector_store(
        self,
        repo_id: Optional[str],
        snap_version: Optional[int],
        backup_rows: Optional[List[tuple]],
    ) -> None:
        if snap_version is not None and hasattr(self.vector_store, "restore_snapshot"):
            try:
                self.vector_store.restore_snapshot(snap_version)
                return
            except Exception as exc:
                logger.error("Failed to restore LanceDB snapshot %s: %s", snap_version, exc)
        if repo_id and backup_rows is not None and hasattr(self.vector_store, "restore_repo_rows"):
            try:
                self.vector_store.restore_repo_rows(repo_id, backup_rows)  # type: ignore[attr-defined]
            except Exception as exc:
                logger.error("Failed to restore SQLite rows for repo %s: %s", repo_id, exc)

    def _normalize_repo_chunks(self, chunks: List[AstCodeChunk], repo_id: Optional[str]) -> None:
        if not repo_id:
            return
        prefix = f"{repo_id}/"
        for c in chunks:
            c.repoFullName = repo_id
            if not c.id.startswith(prefix):
                c.id = f"{prefix}{c.id}"

    def _embed_staged_chunks(
        self,
        chunks: List[AstCodeChunk],
        progress_callback: Optional[Callable[[int, int], None]] = None,
    ) -> np.ndarray:
        """Compute embeddings for all chunks in batches BEFORE mutating any database store."""
        if not chunks:
            return np.empty((0, 0), dtype=np.float32)

        methods_by_class: Dict[Tuple[str, str], List[AstCodeChunk]] = {}
        for c in chunks:
            if "." in c.identifier and c.astNodeType in ("FunctionDef", "AsyncFunctionDef"):
                owner = c.identifier.split(".", 1)[0]
                methods_by_class.setdefault((c.filePath, owner), []).append(c)

        total = len(chunks)
        batches: List[np.ndarray] = []
        for i in range(0, total, self.batch_size):
            batch = chunks[i : i + self.batch_size]
            texts = [
                self.prepare_chunk_text(
                    c,
                    sibling_methods=methods_by_class.get((c.filePath, c.identifier))
                    if c.astNodeType == "ClassDef"
                    else None,
                )
                for c in batch
            ]
            emb_batch = np.asarray(self.embedder.embed_documents(texts), dtype=np.float32)
            batches.append(emb_batch)
            if progress_callback is not None:
                try:
                    progress_callback(min(i + len(batch), total), total)
                except Exception:
                    pass

        return np.vstack(batches) if len(batches) > 1 else batches[0]

    def prepare_chunk_text(
        self,
        chunk: AstCodeChunk,
        sibling_methods: Optional[List[AstCodeChunk]] = None,
    ) -> str:
        """Construct the textual representation of an AST/code chunk for semantic embedding.

        Places identifier, file path, language, and the opening code body ahead of
        lengthy sibling method listings or verbose calls so 256-token embedders retain
        core implementation semantics without silent body truncation.
        """
        parts: List[str] = [
            f"Entity: {chunk.identifier}",
            f"Type: {chunk.astNodeType}",
        ]
        if chunk.filePath:
            parts.append(f"File: {chunk.filePath}")
        if chunk.parameters:
            parts.append(f"Parameters: {', '.join(chunk.parameters[:10])}")
        if chunk.code:
            # Keep the primary code body early in the sequence before 256-token truncation
            parts.append(f"Code:\n{chunk.code[:900]}")
        if chunk.docstring:
            parts.append(f"Docstring:\n{chunk.docstring[:300]}")
        if chunk.bases:
            parts.append(f"Inherits: {', '.join(chunk.bases)}")
        if sibling_methods and chunk.astNodeType == "ClassDef":
            method_sigs = []
            for m in sibling_methods[:10]:
                short_name = m.identifier.split(".")[-1]
                params = ", ".join(m.parameters or [])
                method_sigs.append(f"{short_name}({params})")
            if method_sigs:
                parts.append(f"Methods: {'; '.join(method_sigs)}")
        if chunk.calls:
            parts.append(f"Calls: {', '.join(chunk.calls[:12])}")
        return "\n".join(parts)

    def ingest_chunks(
        self,
        chunks: List[AstCodeChunk],
        repo_id: Optional[str] = None,
        replace_repo: bool = False,
        progress_callback: Optional[Callable[[int, int], None]] = None,
        file_hashes: Optional[Dict[str, str]] = None,
    ) -> int:
        """Embed AST chunks in a staging pass, then commit atomically across vector store + FTS5.

        Because embedding completes before any live rows are deleted, mid-run crashes or
        cancellation never leave a repository half-deleted. If FTS5 sync fails after the
        vector store writes, the vector store is rolled back to its prior snapshot.
        """
        self._normalize_repo_chunks(chunks, repo_id)

        if not chunks:
            if replace_repo and repo_id:
                with _DUAL_STORE_WRITE_LOCK:
                    snap_version, backup_rows = self._capture_vector_rollback(repo_id)
                    if isinstance(self.vector_store, BaseVectorStore):
                        self.vector_store.replace_repo_chunks(repo_id, [], np.empty((0, 0), dtype=np.float32))
                    elif hasattr(self.vector_store, "delete_by_repo"):
                        self.vector_store.delete_by_repo(repo_id)
                    if self.fts_index is not None:
                        try:
                            if hasattr(self.fts_index, "replace_repo_chunks"):
                                self.fts_index.replace_repo_chunks(repo_id, [], file_hashes=file_hashes)
                            else:
                                self.fts_index.delete_by_repo(repo_id)
                        except Exception:
                            self._rollback_vector_store(repo_id, snap_version, backup_rows)
                            raise
                    if file_hashes is not None:
                        self._file_hashes_fallback[repo_id.strip().lower()] = dict(file_hashes)
            return 0

        total = len(chunks)
        logger.info(f"Staging embeddings for {total} AST chunks in batches of {self.batch_size}...")
        all_embeddings = self._embed_staged_chunks(chunks, progress_callback=progress_callback)

        with _DUAL_STORE_WRITE_LOCK:
            snap_version, backup_rows = self._capture_vector_rollback(repo_id)

            if replace_repo and repo_id:
                if isinstance(self.vector_store, BaseVectorStore):
                    self.vector_store.replace_repo_chunks(repo_id, chunks, all_embeddings)
                else:
                    if hasattr(self.vector_store, "delete_by_repo"):
                        self.vector_store.delete_by_repo(repo_id)
                    self.vector_store.add_chunks(chunks, all_embeddings)
                if self.fts_index is not None:
                    try:
                        if hasattr(self.fts_index, "replace_repo_chunks"):
                            self.fts_index.replace_repo_chunks(repo_id, chunks, file_hashes=file_hashes)
                        else:
                            self.fts_index.delete_by_repo(repo_id)
                            self.fts_index.upsert_chunks(chunks)
                    except Exception:
                        self._rollback_vector_store(repo_id, snap_version, backup_rows)
                        raise
                if file_hashes is not None:
                    self._file_hashes_fallback[repo_id.strip().lower()] = dict(file_hashes)
            else:
                use_upsert = hasattr(self.vector_store, "upsert_chunks") and callable(
                    getattr(self.vector_store, "upsert_chunks")
                )
                if use_upsert:
                    self.vector_store.upsert_chunks(chunks, all_embeddings)  # type: ignore[attr-defined]
                else:
                    self.vector_store.add_chunks(chunks, all_embeddings)

                if self.fts_index is not None:
                    try:
                        self.fts_index.upsert_chunks(chunks)
                    except Exception:
                        self._rollback_vector_store(repo_id, snap_version, backup_rows)
                        raise

            if hasattr(self.vector_store, "create_ann_index") and self.vector_store.count() >= 256:
                try:
                    self.vector_store.create_ann_index()  # type: ignore[attr-defined]
                except Exception:
                    pass

        logger.info(f"Successfully committed {total} chunks across vector + FTS stores.")
        return total

    def ingest_repository_incremental(
        self,
        repo_id: str,
        root_dir: Union[str, Path],
        files: Sequence[Union[str, Path]],
        include_all_languages: bool = True,
        force_reindex: bool = False,
        progress_callback: Optional[Callable[[int, int], None]] = None,
        scan_progress_callback: Optional[Callable[[int, int], None]] = None,
    ) -> Dict[str, Any]:
        """Hash-diff repository files and embed/commit ONLY added or modified files.

        Falls back to a clean full atomic replace on the first index or if live rows are missing.
        """
        root_str = str(Path(root_dir).resolve())
        current_hashes: Dict[str, str] = {}
        file_by_rel: Dict[str, str] = {}

        for raw_f in files:
            f_str = str(raw_f)
            rel_path = os.path.relpath(f_str, root_str).replace("\\", "/")
            try:
                current_hashes[rel_path] = compute_file_sha256(f_str)
                file_by_rel[rel_path] = f_str
            except OSError:
                continue

        prev_hashes = self.get_repo_file_hashes(repo_id)
        try:
            existing_count = int(self.vector_store.count(repo_id=repo_id))
        except Exception:
            existing_count = 0

        def _parse_files(rel_list: List[str]) -> List[AstCodeChunk]:
            parsed: List[AstCodeChunk] = []
            total_f = len(rel_list)
            for idx, rel in enumerate(rel_list, start=1):
                fpath = file_by_rel[rel]
                if include_all_languages:
                    parsed.extend(self.scanner.scan_repository_file(fpath, repo_root=root_str))
                else:
                    parsed.extend(self.scanner.scan_file(fpath, repo_root=root_str))
                if scan_progress_callback is not None and (idx == total_f or idx % 20 == 0):
                    try:
                        scan_progress_callback(idx, total_f)
                    except Exception:
                        pass
            return parsed

        # Full atomic replace when force_reindex is set, no prior hash baseline exists, or store has no live chunks
        if force_reindex or not prev_hashes or existing_count == 0:
            all_rels = sorted(file_by_rel.keys())
            extracted = _parse_files(all_rels)
            total_chunks = self.ingest_chunks(
                extracted,
                repo_id=repo_id,
                replace_repo=True,
                progress_callback=progress_callback,
                file_hashes=current_hashes,
            )
            return {
                "mode": "full",
                "total_chunks": total_chunks,
                "embedded_chunks": total_chunks,
                "changed_files": len(all_rels),
                "removed_files": 0,
                "unchanged_files": 0,
                "extracted_chunks": extracted,
            }

        changed_or_added = sorted(
            rel for rel, sha in current_hashes.items() if prev_hashes.get(rel) != sha
        )
        removed_files = sorted(rel for rel in prev_hashes if rel not in current_hashes)
        unchanged_files = len(current_hashes) - len(changed_or_added)

        if not changed_or_added and not removed_files:
            if progress_callback is not None:
                try:
                    progress_callback(existing_count, existing_count)
                except Exception:
                    pass
            return {
                "mode": "unchanged",
                "total_chunks": existing_count,
                "embedded_chunks": 0,
                "changed_files": 0,
                "removed_files": 0,
                "unchanged_files": unchanged_files,
                "extracted_chunks": [],
            }

        delta_chunks = _parse_files(changed_or_added)
        self._normalize_repo_chunks(delta_chunks, repo_id)

        delta_embeddings = (
            self._embed_staged_chunks(delta_chunks, progress_callback=progress_callback)
            if delta_chunks
            else np.empty((0, 0), dtype=np.float32)
        )

        stale_files = sorted(set(removed_files) | set(changed_or_added))
        with _DUAL_STORE_WRITE_LOCK:
            snap_version, backup_rows = self._capture_vector_rollback(repo_id)

            self.vector_store.apply_repo_file_delta(
                repo_id=repo_id,
                stale_files=stale_files,
                new_chunks=delta_chunks,
                new_embeddings=delta_embeddings,
            )

            if self.fts_index is not None:
                try:
                    if hasattr(self.fts_index, "apply_repo_file_delta"):
                        self.fts_index.apply_repo_file_delta(
                            repo_id=repo_id,
                            stale_files=stale_files,
                            updated_chunks=delta_chunks,
                            file_hashes=current_hashes,
                        )
                    else:
                        self.fts_index.upsert_chunks(delta_chunks)
                except Exception:
                    self._rollback_vector_store(repo_id, snap_version, backup_rows)
                    raise

            self._file_hashes_fallback[repo_id.strip().lower()] = dict(current_hashes)

            if hasattr(self.vector_store, "create_ann_index") and self.vector_store.count() >= 256:
                try:
                    self.vector_store.create_ann_index()  # type: ignore[attr-defined]
                except Exception:
                    pass

        try:
            final_total = int(self.vector_store.count(repo_id=repo_id))
        except Exception:
            final_total = existing_count

        logger.info(
            "Incremental sync for '%s': %d changed, %d removed, %d unchanged (%d chunks embedded, %d total).",
            repo_id,
            len(changed_or_added),
            len(removed_files),
            unchanged_files,
            len(delta_chunks),
            final_total,
        )
        return {
            "mode": "incremental",
            "total_chunks": final_total,
            "embedded_chunks": len(delta_chunks),
            "changed_files": len(changed_or_added),
            "removed_files": len(removed_files),
            "unchanged_files": unchanged_files,
            "extracted_chunks": delta_chunks,
        }

    def ingest_directory(
        self,
        root_dir: Union[str, Path],
        repo_root: Optional[Union[str, Path]] = None,
        repo_id: Optional[str] = None,
        replace_repo: bool = False,
    ) -> int:
        """Scan a filesystem directory for Python files, parse AST chunks, and ingest them."""
        root_str = str(root_dir)
        repo_str = str(repo_root) if repo_root is not None else None
        chunks = self.scanner.scan_directory(root_str, repo_root=repo_str)
        return self.ingest_chunks(chunks, repo_id=repo_id, replace_repo=replace_repo)

    def ingest_file(
        self,
        file_path: Union[str, Path],
        repo_root: Optional[Union[str, Path]] = None,
        repo_id: Optional[str] = None,
    ) -> int:
        """Parse a single Python file into AST chunks and ingest them into the vector store."""
        file_str = str(file_path)
        repo_str = str(repo_root) if repo_root is not None else None
        chunks = self.scanner.scan_file(file_str, repo_root=repo_str)
        return self.ingest_chunks(chunks, repo_id=repo_id)
