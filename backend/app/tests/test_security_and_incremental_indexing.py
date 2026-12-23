"""Tests for symlink/git-clone security hardening, atomic dual-store rollback, and incremental indexing."""

from pathlib import Path
from typing import List
from unittest.mock import MagicMock, patch
import numpy as np
import pytest

from app.core.embedding import BaseEmbeddingModel
from app.models.chunk import AstCodeChunk
from app.parser.scanner import CodebaseScanner
from app.services.ingestion import VectorIngestionService
from app.vector_store.fts_index import SQLiteFTSIndex
from app.vector_store.lance_store import LanceDBVectorStore
from app.vector_store.sqlite_store import SQLiteVectorStore


class CountingMockEmbedder(BaseEmbeddingModel):
    """Deterministic embedder that tracks call counts and can inject failures."""

    def __init__(self, dimension: int = 16, fail_on_call: int | None = None) -> None:
        self._dim = dimension
        self.fail_on_call = fail_on_call
        self.embed_calls = 0
        self.embedded_texts: List[str] = []

    @property
    def dimension(self) -> int:
        return self._dim

    def embed_documents(self, texts: List[str]) -> np.ndarray:
        self.embed_calls += 1
        if self.fail_on_call is not None and self.embed_calls == self.fail_on_call:
            raise RuntimeError("Simulated mid-batch embedding OOM")
        self.embedded_texts.extend(texts)
        vecs = np.zeros((len(texts), self._dim), dtype=np.float32)
        for idx, t in enumerate(texts):
            vecs[idx, hash(t) % self._dim] = 1.0
        return vecs

    def embed_query(self, text: str) -> np.ndarray:
        return self.embed_documents([text])[0]


def test_scanner_rejects_symlinks_and_root_escapes(tmp_path: Path, monkeypatch):
    """CodebaseScanner skips symlinked files/dirs and paths resolving outside repo_root."""
    repo = tmp_path / "repo"
    repo.mkdir()
    secret = tmp_path / "secret.py"
    secret.write_text("SECRET_KEY = 'do-not-index'\n", encoding="utf-8")

    safe_file = repo / "app.py"
    safe_file.write_text("def hello():\n    return 'ok'\n", encoding="utf-8")
    fake_link = repo / "leak.py"
    fake_link.write_text("def leaked():\n    return 'bad'\n", encoding="utf-8")

    orig_is_symlink = Path.is_symlink

    def patched_is_symlink(self: Path) -> bool:
        if self.name == "leak.py":
            return True
        return orig_is_symlink(self)

    monkeypatch.setattr(Path, "is_symlink", patched_is_symlink)

    scanner = CodebaseScanner()
    py_files = scanner.find_python_files(str(repo))
    repo_files = scanner.find_repository_files(str(repo))

    assert [Path(p).name for p in py_files] == ["app.py"]
    assert [Path(p).name for p in repo_files] == ["app.py"]
    # Direct scan calls also refuse symlinks and files outside repo_root
    assert scanner.scan_file(str(fake_link), repo_root=str(repo)) == []
    assert scanner.scan_repository_file(str(fake_link), repo_root=str(repo)) == []
    assert scanner.scan_repository_file(str(secret), repo_root=str(repo)) == []


def test_github_clone_uses_hardened_git_flags(tmp_path: Path):
    """POST /api/v1/index/github invokes git clone with hooks, symlinks, file://, and submodules disabled."""
    from fastapi.testclient import TestClient
    from app.main import app
    from app.api.v1.endpoints import index as index_mod

    captured_cmds: List[List[str]] = []

    def fake_run(cmd, **kwargs):
        captured_cmds.append(list(cmd))
        if "clone" in cmd:
            target_dir = Path(cmd[-1])
            target_dir.mkdir(parents=True, exist_ok=True)
            (target_dir / "main.py").write_text("def entry():\n    return 1\n", encoding="utf-8")
            return MagicMock(returncode=0, stdout="", stderr="")
        return MagicMock(returncode=0, stdout="deadbeef1234", stderr="")

    with (
        patch.object(index_mod, "CLONED_REPOS_ROOT", tmp_path / "cloned"),
        patch.object(index_mod.subprocess, "run", side_effect=fake_run),
        patch.object(index_mod.github_client, "get_repository", side_effect=RuntimeError("offline")),
        patch.object(index_mod.repo_registry, "record_indexed_repository"),
    ):
        client = TestClient(app)
        resp = client.post(
            "/api/v1/index/github",
            json={"repo_url": "https://github.com/acme/safe-demo"},
        )
        assert resp.status_code == 200, resp.text

    import os
    clone_cmd = next(c for c in captured_cmds if "clone" in c)
    assert "-c" in clone_cmd
    assert f"core.hooksPath={os.devnull}" in clone_cmd
    assert "core.symlinks=false" in clone_cmd
    assert "core.fsmonitor=false" in clone_cmd
    assert "protocol.file.allow=never" in clone_cmd
    assert "protocol.ext.allow=never" in clone_cmd
    assert "--no-recurse-submodules" in clone_cmd
    assert "--" in clone_cmd


def test_staged_embedding_failure_preserves_existing_live_index(tmp_path: Path):
    """If embedding crashes mid-batch during re-index, existing vector + FTS5 rows stay intact."""
    vs = SQLiteVectorStore(db_path=":memory:", dimension=16)
    vs.initialize()
    fts = SQLiteFTSIndex(db_path=":memory:")
    embedder = CountingMockEmbedder(dimension=16)
    svc = VectorIngestionService(embedder=embedder, vector_store=vs, fts_index=fts, batch_size=1)

    initial_chunk = AstCodeChunk(
        id="alpha.py:keep_me:1",
        filePath="alpha.py",
        fileName="alpha.py",
        astNodeType="FunctionDef",
        identifier="keep_me",
        startLine=1,
        endLine=2,
        code="def keep_me():\n    return 42",
    )
    svc.ingest_chunks([initial_chunk], repo_id="demo", replace_repo=True)
    assert vs.count(repo_id="demo") == 1
    assert fts.count() == 1

    # Simulate OOM on the 2nd batch of a replacement re-index
    embedder.fail_on_call = embedder.embed_calls + 2
    replacement = [
        AstCodeChunk(
            id="b1.py:first:1",
            filePath="b1.py",
            fileName="b1.py",
            astNodeType="FunctionDef",
            identifier="first",
            startLine=1,
            endLine=2,
            code="def first(): pass",
        ),
        AstCodeChunk(
            id="b2.py:second:1",
            filePath="b2.py",
            fileName="b2.py",
            astNodeType="FunctionDef",
            identifier="second",
            startLine=1,
            endLine=2,
            code="def second(): pass",
        ),
    ]
    with pytest.raises(RuntimeError, match="Simulated mid-batch embedding OOM"):
        svc.ingest_chunks(replacement, repo_id="demo", replace_repo=True)

    # Original live rows remain untouched in BOTH stores
    live_chunks = vs.list_by_repo("demo")
    assert [c.identifier for c in live_chunks] == ["keep_me"]
    assert fts.count() == 1


@pytest.mark.parametrize("store_kind", ["sqlite", "lancedb"])
def test_fts_commit_failure_rolls_back_vector_store(tmp_path: Path, store_kind: str):
    """If FTS5 commit fails after vector-store write, the vector store rolls back cleanly."""
    if store_kind == "lancedb":
        vs = LanceDBVectorStore(db_path=str(tmp_path / "lancedb"), dimension=16)
    else:
        vs = SQLiteVectorStore(db_path=":memory:", dimension=16)
    vs.initialize()

    fts = SQLiteFTSIndex(db_path=":memory:")
    embedder = CountingMockEmbedder(dimension=16)
    svc = VectorIngestionService(embedder=embedder, vector_store=vs, fts_index=fts)

    v1 = AstCodeChunk(
        id="v1.py:stable_fn:1",
        filePath="v1.py",
        fileName="v1.py",
        astNodeType="FunctionDef",
        identifier="stable_fn",
        startLine=1,
        endLine=2,
        code="def stable_fn(): return 1",
    )
    svc.ingest_chunks([v1], repo_id="atomic_repo", replace_repo=True)
    assert [c.identifier for c in vs.list_by_repo("atomic_repo")] == ["stable_fn"]

    v2 = AstCodeChunk(
        id="v2.py:corrupt_fn:1",
        filePath="v2.py",
        fileName="v2.py",
        astNodeType="FunctionDef",
        identifier="corrupt_fn",
        startLine=1,
        endLine=2,
        code="def corrupt_fn(): return 2",
    )
    with patch.object(fts, "replace_repo_chunks", side_effect=RuntimeError("disk full")):
        with pytest.raises(RuntimeError, match="disk full"):
            svc.ingest_chunks([v2], repo_id="atomic_repo", replace_repo=True)

    # Vector store rolled back to exact v1 state — zero drift with FTS5
    assert [c.identifier for c in vs.list_by_repo("atomic_repo")] == ["stable_fn"]
    assert fts.count() == 1
    vs.close()


def test_incremental_file_hash_indexing_skips_unchanged_and_applies_deltas(tmp_path: Path):
    """Unchanged files skip embedding; modified & deleted files update incrementally across both stores."""
    repo = tmp_path / "inc_repo"
    repo.mkdir()
    file_a = repo / "a.py"
    file_b = repo / "b.py"
    file_a.write_text("def func_a():\n    return 'a1'\n", encoding="utf-8")
    file_b.write_text("def func_b():\n    return 'b1'\n", encoding="utf-8")

    vs = SQLiteVectorStore(db_path=":memory:", dimension=16)
    vs.initialize()
    fts = SQLiteFTSIndex(db_path=":memory:")
    embedder = CountingMockEmbedder(dimension=16)
    svc = VectorIngestionService(embedder=embedder, vector_store=vs, fts_index=fts)

    # 1. Initial full index embeds both files
    files = svc.scanner.find_repository_files(str(repo))
    res1 = svc.ingest_repository_incremental("inc_repo", repo, files)
    assert res1["mode"] == "full"
    assert res1["total_chunks"] == 2
    assert embedder.embed_calls == 1

    # 2. Re-index with zero file modifications -> 0 embed calls!
    res2 = svc.ingest_repository_incremental("inc_repo", repo, files)
    assert res2["mode"] == "unchanged"
    assert res2["embedded_chunks"] == 0
    assert res2["unchanged_files"] == 2
    assert embedder.embed_calls == 1

    # 3. Modify a.py, delete b.py, add c.py -> only a.py and c.py are embedded; b.py is removed
    file_a.write_text("def func_a_updated():\n    return 'a2'\n", encoding="utf-8")
    file_b.unlink()
    file_c = repo / "c.py"
    file_c.write_text("def func_c():\n    return 'c1'\n", encoding="utf-8")

    files_after = svc.scanner.find_repository_files(str(repo))
    res3 = svc.ingest_repository_incremental("inc_repo", repo, files_after)
    assert res3["mode"] == "incremental"
    assert res3["changed_files"] == 2
    assert res3["removed_files"] == 1
    assert res3["total_chunks"] == 2
    assert embedder.embed_calls == 2

    live_idents = sorted(c.identifier for c in vs.list_by_repo("inc_repo"))
    assert live_idents == ["func_a_updated", "func_c"]
    assert fts.count() == 2
    assert set(fts.get_repo_file_hashes("inc_repo").keys()) == {"a.py", "c.py"}
