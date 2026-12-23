"""Tests for SQLite workspace conversation persistence and persistent Strata graph caching."""

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints import repos as repos_mod
from app.core.embedding import MockEmbeddingModel
from app.main import create_app
from app.models.chunk import AstCodeChunk
from app.services.repo_registry import RepositoryItem
from app.services.workspace_store import MAX_MESSAGES_PER_SCOPE, SQLiteWorkspaceStore
from app.vector_store.fts_index import SQLiteFTSIndex
from app.vector_store.sqlite_store import SQLiteVectorStore


class TestSQLiteWorkspaceStore:
    def test_crud_message_cap_and_validation(self, tmp_path):
        db_file = tmp_path / "workspace.db"
        store = SQLiteWorkspaceStore(db_path=str(db_file))

        empty = store.get_conversation("repo:psf/requests")
        assert empty["messages"] == []
        assert empty["updated_at"] is None

        msgs = [{"id": f"m-{i}", "role": "user", "content": f"q{i}"} for i in range(55)]
        saved = store.save_conversation("repo:psf/requests", msgs)
        assert saved["message_count"] == MAX_MESSAGES_PER_SCOPE

        # Re-open from disk to prove persistence across restarts
        store.close()
        reopened = SQLiteWorkspaceStore(db_path=str(db_file))
        loaded = reopened.get_conversation("repo:psf/requests")
        assert len(loaded["messages"]) == MAX_MESSAGES_PER_SCOPE
        assert loaded["messages"][0]["id"] == "m-15"
        assert loaded["messages"][-1]["id"] == "m-54"

        assert reopened.delete_conversation("repo:psf/requests") is True
        assert reopened.get_conversation("repo:psf/requests")["messages"] == []

        with pytest.raises(ValueError):
            reopened.get_conversation("bad scope with spaces!")
        reopened.close()


class TestWorkspaceConversationEndpoints:
    def test_put_get_delete_conversation_round_trip(self):
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        app = create_app(vector_store=vs, embedder=MockEmbeddingModel(dimension=8))
        with TestClient(app) as client:
            r0 = client.get("/api/v1/workspace/conversation", params={"scope_key": "repo:psf/requests"})
            assert r0.status_code == 200
            assert r0.json()["messages"] == []

            sample_messages = [
                {"id": "u-1", "role": "user", "content": "How does Session.send work?", "timestamp": "10:00"},
                {"id": "a-1", "role": "assistant", "content": "Session.send dispatches via adapters.", "timestamp": "10:01"},
            ]
            r_put = client.put(
                "/api/v1/workspace/conversation",
                json={"scope_key": "repo:psf/requests", "messages": sample_messages},
            )
            assert r_put.status_code == 200
            assert r_put.json()["message_count"] == 2

            r_get = client.get("/api/v1/workspace/conversation", params={"scope_key": "repo:psf/requests"})
            assert r_get.status_code == 200
            assert len(r_get.json()["messages"]) == 2
            assert r_get.json()["messages"][0]["content"] == "How does Session.send work?"

            r_del = client.delete("/api/v1/workspace/conversation", params={"scope_key": "repo:psf/requests"})
            assert r_del.status_code == 200
            assert r_del.json()["deleted"] is True

            r_after = client.get("/api/v1/workspace/conversation", params={"scope_key": "repo:psf/requests"})
            assert r_after.json()["messages"] == []

            r_bad = client.get("/api/v1/workspace/conversation", params={"scope_key": "invalid key!"})
            assert r_bad.status_code == 400


class TestPersistentStrataGraphCache:
    def test_fts_strata_cache_invalidation_on_delta_and_delete(self, tmp_path):
        db_file = tmp_path / "fts_index.db"
        fts = SQLiteFTSIndex(db_path=str(db_file))
        chunk = AstCodeChunk(
            id="app.py:main:1",
            filePath="app.py",
            fileName="app.py",
            astNodeType="FunctionDef",
            identifier="main",
            startLine=1,
            endLine=3,
            code="def main():\n    return 1\n",
            repoFullName="demo",
        )
        fts.replace_repo_chunks("demo", [chunk], file_hashes={"app.py": "hash_v1"})
        fp1 = fts.compute_repo_fingerprint("demo", extra_salt="count=1")
        fts.set_strata_cache("demo", fp1, '{"cached": true}')

        # Survives reopening SQLite from disk
        fts.close()
        fts2 = SQLiteFTSIndex(db_path=str(db_file))
        assert fts2.get_strata_cache("demo", fp1) == '{"cached": true}'

        # Incremental delta invalidates cache and changes fingerprint
        fts2.apply_repo_file_delta("demo", ["app.py"], [chunk], file_hashes={"app.py": "hash_v2"})
        fp2 = fts2.compute_repo_fingerprint("demo", extra_salt="count=1")
        assert fp2 != fp1
        assert fts2.get_strata_cache("demo", fp1) is None
        assert fts2.get_strata_cache("demo", fp2) is None

        fts2.set_strata_cache("demo", fp2, '{"cached": 2}')
        assert fts2.get_strata_cache("demo", fp2) == '{"cached": 2}'
        fts2.delete_by_repo("demo")
        assert fts2.get_strata_cache("demo", fp2) is None
        fts2.close()

    def test_strata_endpoint_serves_sqlite_cache_after_ram_cache_clear(self):
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        chunk = AstCodeChunk(
            id="core.py:run:1",
            filePath="core.py",
            fileName="core.py",
            astNodeType="FunctionDef",
            identifier="run",
            startLine=1,
            endLine=3,
            code="def run():\n    return 42\n",
            repoFullName="demo_cached",
        )
        vs.add_chunks([chunk], [[0.1] * 8])
        fake_repo = RepositoryItem(
            id="demo_cached",
            name="demo_cached",
            path="demo_cached",
            chunks_count=1,
            files_count=1,
            status="indexed",
        )

        app = create_app(vector_store=vs, embedder=MockEmbeddingModel(dimension=8))
        with (
            patch.object(repos_mod.repo_registry, "get_repository", return_value=fake_repo),
            patch.object(repos_mod, "build_strata_graph", wraps=repos_mod.build_strata_graph) as build_spy,
            TestClient(app) as client,
        ):
            r1 = client.get("/api/v1/repos/demo_cached/strata-graph")
            assert r1.status_code == 200
            assert build_spy.call_count == 1

            # Clear RAM LRU to simulate backend restart; SQLite cache should satisfy without rebuilding
            repos_mod.invalidate_strata_cache("demo_cached")
            r2 = client.get("/api/v1/repos/demo_cached/strata-graph")
            assert r2.status_code == 200
            assert r2.json()["repoId"] == "demo_cached"
            assert build_spy.call_count == 1
