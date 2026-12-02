"""Regression tests for backend startup, caching, column projection, and vector counting optimizations."""

from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import pytest

from app.core.embedding import SentenceTransformerEmbedder
from app.models.chunk import AstCodeChunk
from app.services.ingestion import VectorIngestionService
from app.services.retrieval import RetrievalService
from app.vector_store.lance_store import LanceDBVectorStore
from app.vector_store.sqlite_store import SQLiteVectorStore
from app.api.v1.endpoints.repos import (
    get_repository_tree,
    invalidate_strata_cache,
)


def _make_chunk(idx: int, repo: str = "perf_repo", code: str = "def fn():\n    return 1\n") -> AstCodeChunk:
    return AstCodeChunk(
        id=f"{repo}/mod_{idx}.py:fn_{idx}:1",
        filePath=f"mod_{idx}.py",
        fileName=f"mod_{idx}.py",
        astNodeType="FunctionDef",
        identifier=f"fn_{idx}",
        startLine=1,
        endLine=2,
        code=code,
        repoFullName=repo,
        parameters=["x"],
        calls=[],
    )


def test_sentence_transformer_query_lru_cache_avoids_duplicate_encode():
    embedder = SentenceTransformerEmbedder(query_cache_size=4)
    fake_model = MagicMock()
    fake_model.encode.return_value = np.ones(384, dtype=np.float32) * 0.5
    fake_model.get_sentence_embedding_dimension.return_value = 384
    embedder._model = fake_model

    v1 = embedder.embed_query("how does Session.send work?")
    v2 = embedder.embed_query("how does Session.send work?")

    assert fake_model.encode.call_count == 1
    assert np.allclose(v1, v2)
    # Mutating returned buffer must not corrupt cache
    v1[0] = 999.0
    v3 = embedder.embed_query("how does Session.send work?")
    assert v3[0] == pytest.approx(0.5)


def test_lance_list_by_repo_projection_and_native_count(tmp_path: Path):
    store = LanceDBVectorStore(db_path=str(tmp_path / "lancedb"), dimension=8)
    store.initialize()

    chunks = [_make_chunk(i, repo="repo_a", code=f"def fn_{i}():\n    return {i}\n") for i in range(3)]
    chunks.append(_make_chunk(9, repo="repo_b", code="def other():\n    pass\n"))
    embs = np.ones((len(chunks), 8), dtype=np.float32)
    store.add_chunks(chunks, embs)

    assert store.count("repo_a") == 3
    assert store.count("repo_b") == 1

    projected = store.list_by_repo("repo_a", limit=100, include_code=False)
    assert len(projected) == 3
    assert all(c.code == "" for c in projected)
    assert {c.identifier for c in projected} == {"fn_0", "fn_1", "fn_2"}

    full = store.list_by_repo("repo_a", limit=100, include_code=True)
    assert all("return" in c.code for c in full)
    store.close()


def test_sqlite_list_by_repo_projection_omits_code(tmp_path: Path):
    store = SQLiteVectorStore(db_path=str(tmp_path / "vec.db"), dimension=8)
    store.initialize()

    chunks = [_make_chunk(i, repo="repo_sqlite", code=f"def fn_{i}():\n    return {i}\n") for i in range(2)]
    store.add_chunks(chunks, np.ones((2, 8), dtype=np.float32))

    projected = store.list_by_repo("repo_sqlite", limit=100, include_code=False)
    assert len(projected) == 2
    assert all(c.code == "" for c in projected)
    assert {c.identifier for c in projected} == {"fn_0", "fn_1"}
    store.close()


def test_ingestion_replace_repo_skips_redundant_upsert_delete():
    fake_store = MagicMock()
    fake_store.count.return_value = 1
    fake_embedder = MagicMock()
    fake_embedder.embed_documents.return_value = np.ones((1, 8), dtype=np.float32)

    svc = VectorIngestionService(embedder=fake_embedder, vector_store=fake_store)
    svc.ingest_chunks([_make_chunk(1, repo="clean_repo")], repo_id="clean_repo", replace_repo=True)

    fake_store.delete_by_repo.assert_called_once_with("clean_repo")
    fake_store.upsert_chunks.assert_not_called()
    fake_store.add_chunks.assert_called_once()


def test_repo_tree_cache_hit_and_invalidation(monkeypatch):
    from app.api.v1.endpoints import repos as repos_mod
    from app.schemas.ast_chunk import RepositoryItem

    invalidate_strata_cache()
    fake_repo = RepositoryItem(
        id="cache_repo",
        name="cache_repo",
        path="sample_codebase",
        sourceType="local",
        isIndexed=True,
        chunkCount=1,
    )
    monkeypatch.setattr(repos_mod.repo_registry, "get_repository", lambda _rid: fake_repo)

    fake_store = MagicMock()
    fake_store.count.return_value = 1
    fake_store.list_by_repo.return_value = [_make_chunk(1, repo="cache_repo")]
    retrieval = RetrievalService(vector_store=fake_store, embedder=MagicMock())

    resp1 = get_repository_tree("cache_repo", retrieval_service=retrieval)
    resp2 = get_repository_tree("cache_repo", retrieval_service=retrieval)

    assert resp1 is resp2
    assert fake_store.list_by_repo.call_count == 1

    invalidate_strata_cache("cache_repo")
    get_repository_tree("cache_repo", retrieval_service=retrieval)
    assert fake_store.list_by_repo.call_count == 2
