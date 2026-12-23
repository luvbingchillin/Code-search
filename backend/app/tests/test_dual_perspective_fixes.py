"""Regression tests for dual-perspective audit fixes (multi-repo FTS, ReDoS, Strata cache isolation, LLM proxy)."""

import os
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints import repos as repos_mod
from app.core.embedding import MockEmbeddingModel
from app.main import create_app
from app.models.chunk import AstCodeChunk
from app.services.repo_registry import RepositoryItem
from app.services.retrieval import RetrievalService
from app.vector_store.fts_index import SQLiteFTSIndex
from app.vector_store.sqlite_store import SQLiteVectorStore


def _make_chunk(repo: str, idx: int, code: str = "def send_request():\n    return 200\n") -> AstCodeChunk:
    return AstCodeChunk(
        id=f"{repo}:mod_{idx}.py:fn_{idx}:1",
        filePath=f"src/mod_{idx}.py",
        fileName=f"mod_{idx}.py",
        astNodeType="FunctionDef",
        identifier=f"fn_{idx}",
        startLine=1,
        endLine=3,
        code=code,
        repoFullName=repo,
    )


class TestDualPerspectiveBackendFixes:
    def test_multi_repo_group_exact_and_regex_interleaving_no_nameerror(self):
        """Regression for NameError('Dict') when multi-repo search exceeds top_k."""
        fts = SQLiteFTSIndex(db_path=":memory:")
        chunks_a = [_make_chunk("repo-a", i) for i in range(6)]
        chunks_b = [_make_chunk("repo-b", i) for i in range(6)]
        fts.replace_repo_chunks("repo-a", chunks_a)
        fts.replace_repo_chunks("repo-b", chunks_b)

        exact_hits = fts.search_exact_or_regex(
            pattern="send_request",
            is_regex=False,
            top_k=4,
            repo_ids=["repo-a", "repo-b"],
        )
        assert len(exact_hits) == 4
        assert {c.repoFullName for c in exact_hits} == {"repo-a", "repo-b"}

        regex_hits = fts.search_exact_or_regex(
            pattern=r"def\s+send_request",
            is_regex=True,
            top_k=4,
            repo_ids=["repo-a", "repo-b"],
        )
        assert len(regex_hits) == 4
        assert {c.repoFullName for c in regex_hits} == {"repo-a", "repo-b"}
        fts.close()

    def test_redos_patterns_rejected_and_normal_regex_allowed(self):
        """Alternation/nested-group/repeated-atom ReDoS patterns are blocked without breaking normal code regexes."""
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        fts = SQLiteFTSIndex(db_path=":memory:")
        svc = RetrievalService(
            vector_store=vs,
            embedder=MockEmbeddingModel(dimension=8),
            fts_index=fts,
        )

        for unsafe in ("(a|a)+$", "((a+)b)+$", "a*a*a*a*b", "(a+)+"):
            res = svc.search_semantic(query=unsafe, search_mode="regex")
            assert res.regex_error is not None, f"Expected ReDoS rejection for {unsafe}"
            assert res.chunks == []

        for safe in (r"def\s+\w+\(", r"(get|post)_request", r"https?://[a-z]+"):
            assert RetrievalService._is_unsafe_regex(safe) is False
        fts.close()

    def test_per_repo_strata_cache_isolated_when_other_repo_changes(self):
        """Indexing Repo B must not thrash Repo A's persisted SQLite Strata cache."""
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        vs.add_chunks([_make_chunk("repo-a", 1)], [[0.1] * 8])
        repo_a = RepositoryItem(
            id="repo-a", name="repo-a", path="repo-a", chunks_count=1, files_count=1, status="indexed"
        )

        app = create_app(vector_store=vs, embedder=MockEmbeddingModel(dimension=8))
        with (
            patch.object(repos_mod.repo_registry, "get_repository", return_value=repo_a),
            patch.object(repos_mod, "build_strata_graph", wraps=repos_mod.build_strata_graph) as build_spy,
            TestClient(app) as client,
        ):
            r1 = client.get("/api/v1/repos/repo-a/strata-graph")
            assert r1.status_code == 200
            assert build_spy.call_count == 1

            # Mutate Repo B and clear RAM LRU; Repo A's SQLite cache must still hit
            vs.add_chunks([_make_chunk("repo-b", 1), _make_chunk("repo-b", 2)], [[0.2] * 8, [0.3] * 8])
            repos_mod.invalidate_strata_cache("repo-a")

            r2 = client.get("/api/v1/repos/repo-a/strata-graph")
            assert r2.status_code == 200
            assert build_spy.call_count == 1

    def test_llm_proxy_rejects_oversized_message_list(self):
        """ExternalChatRequest enforces message count bounds."""
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        app = create_app(vector_store=vs, embedder=MockEmbeddingModel(dimension=8))
        with TestClient(app) as client:
            too_many = [{"role": "user", "content": "hi"}] * 101
            resp = client.post(
                "/api/v1/llm/chat",
                json={
                    "base_url": "http://localhost:11434/v1",
                    "model": "qwen2.5-coder:7b",
                    "messages": too_many,
                    "stream": False,
                },
            )
            assert resp.status_code == 422

    def test_root_symlink_rejected_before_resolve(self, tmp_path):
        """POST /api/v1/index rejects a root directory that is a symlink."""
        real_dir = tmp_path / "real_repo"
        real_dir.mkdir()
        (real_dir / "main.py").write_text("def hello():\n    return 1\n", encoding="utf-8")
        link_dir = tmp_path / "linked_repo"
        try:
            os.symlink(real_dir, link_dir, target_is_directory=True)
        except OSError:
            pytest.skip("Symlink creation requires elevated privileges on this Windows host")

        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        app = create_app(vector_store=vs, embedder=MockEmbeddingModel(dimension=8))
        with TestClient(app) as client:
            resp = client.post("/api/v1/index", json={"source_dir": str(link_dir)})
            assert resp.status_code == 400
            assert "symbolic link" in resp.json()["detail"].lower()
