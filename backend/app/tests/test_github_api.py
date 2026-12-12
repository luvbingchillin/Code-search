"""Unit and API tests for GitHub REST API integration, upstream sync checks, and semantic Similar Code."""

from pathlib import Path
from typing import Any, Dict, List
import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.schemas.ast_chunk import GitHubRepoMetadata
from app.services.github_client import GitHubApiClient, github_client
from app.services.repo_registry import RepoRegistry


class _FakeHttpxResponse:
    def __init__(self, status_code: int, payload: Any, headers: Dict[str, str] | None = None):
        self.status_code = status_code
        self._payload = payload
        self.headers = headers or {"X-RateLimit-Remaining": "58"}
        self.text = str(payload)

    def json(self):
        return self._payload


@pytest.fixture
def github_test_client(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "github_test.db"
    registry_file = tmp_path / "repos_registry.json"

    isolated_registry = RepoRegistry(registry_file=registry_file)
    from app.api.v1.endpoints import index as index_ep
    from app.api.v1.endpoints import repos as repos_ep

    monkeypatch.setattr(repos_ep, "repo_registry", isolated_registry)
    monkeypatch.setattr(index_ep, "repo_registry", isolated_registry)
    github_client.clear_cache()

    settings = Settings(
        vector_db_type="sqlite",
        sqlite_db_path=str(db_file),
        use_mock_embedder=True,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        yield client, isolated_registry, tmp_path


def test_github_search_repos_metadata_issues_and_ttl_cache(github_test_client, monkeypatch):
    client, _, _ = github_test_client
    call_log: List[str] = []

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params=None, headers=None):
            call_log.append(f"{url}|{params}")
            if url.endswith("/search/repositories"):
                return _FakeHttpxResponse(
                    200,
                    {
                        "total_count": 1,
                        "items": [
                            {
                                "name": "httpx",
                                "full_name": "encode/httpx",
                                "owner": {"login": "encode"},
                                "html_url": "https://github.com/encode/httpx",
                                "description": "A next generation HTTP client for Python.",
                                "stargazers_count": 14200,
                                "forks_count": 920,
                                "language": "Python",
                                "license": {"spdx_id": "BSD-3-Clause"},
                                "topics": ["http", "async", "python"],
                                "default_branch": "master",
                                "size": 5400,
                                "pushed_at": "2026-01-15T10:00:00Z",
                            }
                        ],
                    },
                    headers={"X-RateLimit-Remaining": "9"},
                )
            if url.endswith("/repos/encode/httpx"):
                return _FakeHttpxResponse(
                    200,
                    {
                        "name": "httpx",
                        "full_name": "encode/httpx",
                        "owner": {"login": "encode"},
                        "html_url": "https://github.com/encode/httpx",
                        "description": "A next generation HTTP client for Python.",
                        "stargazers_count": 14200,
                        "language": "Python",
                        "license": {"spdx_id": "BSD-3-Clause"},
                        "topics": ["http", "async"],
                        "default_branch": "master",
                        "size": 5400,
                    },
                )
            if url.endswith("/search/issues"):
                return _FakeHttpxResponse(
                    200,
                    {
                        "total_count": 1,
                        "items": [
                            {
                                "number": 3102,
                                "title": "AsyncClient redirect handling drops Authorization header",
                                "state": "open",
                                "html_url": "https://github.com/encode/httpx/issues/3102",
                                "labels": [{"name": "bug"}, {"name": "redirects"}],
                                "comments": 4,
                                "updated_at": "2026-01-10T12:00:00Z",
                            }
                        ],
                    },
                )
            return _FakeHttpxResponse(404, {"message": "Not Found"})

    monkeypatch.setattr(httpx, "Client", FakeClient)

    # 1. Search repositories + verify TTL cache avoids duplicate HTTP requests
    r1 = client.get("/api/v1/github/search", params={"q": "http client", "language": "python"})
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["total_count"] == 1
    assert d1["items"][0]["full_name"] == "encode/httpx"
    assert d1["items"][0]["stars"] == 14200
    assert d1["items"][0]["size_kb"] == 5400
    assert d1["rate_limit_remaining"] == 9

    r1_cached = client.get("/api/v1/github/search", params={"q": "http client", "language": "python"})
    assert r1_cached.status_code == 200
    assert len(call_log) == 1  # served from 5-min TTL cache

    # 2. Single repo metadata
    r2 = client.get("/api/v1/github/repos/encode/httpx")
    assert r2.status_code == 200
    assert r2.json()["license"] == "BSD-3-Clause"

    # 3. Symbol-related issues lookup
    r3 = client.get("/api/v1/github/repos/encode/httpx/issues", params={"q": "AsyncClient"})
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["total_count"] == 1
    assert d3["items"][0]["number"] == 3102
    assert d3["items"][0]["labels"] == ["bug", "redirects"]

    # 4. Path-traversal / invalid slug guard
    bad = client.get("/api/v1/github/repos/encode/bad..repo")
    assert bad.status_code == 400


def test_github_rate_limit_returns_429_with_token_hint(github_test_client, monkeypatch):
    client, _, _ = github_test_client

    class RateLimitedClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params=None, headers=None):
            return _FakeHttpxResponse(
                403,
                {"message": "API rate limit exceeded"},
                headers={"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1799999999"},
            )

    monkeypatch.setattr(httpx, "Client", RateLimitedClient)

    resp = client.get("/api/v1/github/search", params={"q": "fastapi"})
    assert resp.status_code == 429
    assert "APP_GITHUB_TOKEN" in resp.json()["detail"]


def test_repo_github_sync_status_and_local_privacy_boundary(github_test_client, monkeypatch):
    client, registry, tmp_path = github_test_client

    # Record a local repo (no github_meta) and a cloned GitHub repo
    local_dir = tmp_path / "private_app"
    local_dir.mkdir()
    registry.record_indexed_repository(
        source_dir=str(local_dir),
        files_count=1,
        chunks_count=3,
        repo_id_override="private_app",
    )
    registry.record_indexed_repository(
        source_dir="data/cloned_repos/encode__httpx",
        files_count=10,
        chunks_count=50,
        name="encode/httpx",
        repo_id_override="encode__httpx",
        github_meta=GitHubRepoMetadata(
            owner="encode",
            repo="httpx",
            full_name="encode/httpx",
            html_url="https://github.com/encode/httpx",
            default_branch="master",
            indexed_commit_sha="aaa1111",
        ),
    )

    # Local repo MUST reject github-status with 400 (never calls GitHub API)
    local_resp = client.get("/api/v1/repos/private_app/github-status")
    assert local_resp.status_code == 400

    # Mock upstream commit HEAD differing from indexed_commit_sha
    monkeypatch.setattr(github_client, "get_branch_head_sha", lambda o, r, b: "bbb2222")
    gh_resp = client.get("/api/v1/repos/encode__httpx/github-status")
    assert gh_resp.status_code == 200
    data = gh_resp.json()
    assert data["indexed_sha"] == "aaa1111"
    assert data["latest_sha"] == "bbb2222"
    assert data["is_outdated"] is True


def test_similar_chunks_endpoint_excludes_self_and_returns_neighbors(github_test_client):
    client, _, tmp_path = github_test_client

    repo_dir = tmp_path / "sim_repo"
    repo_dir.mkdir()
    (repo_dir / "retry.py").write_text(
        "def retry_http_request(url, attempts=3):\n"
        "    for _ in range(attempts):\n"
        "        return url\n\n"
        "def backoff_http_call(endpoint, retries=3):\n"
        "    for _ in range(retries):\n"
        "        return endpoint\n\n"
        "def format_currency(amount):\n"
        "    return f'${amount:.2f}'\n",
        encoding="utf-8",
    )

    idx = client.post("/api/v1/index", json={"source_dir": str(repo_dir)})
    assert idx.status_code == 200

    chunks = client.get("/api/v1/repos/sim_repo/chunks").json()
    target = next(c for c in chunks if c["identifier"] == "retry_http_request")

    sim_resp = client.get(f"/api/v1/chunks/{target['id']}/similar", params={"top_k": 3, "repo_id": "sim_repo"})
    assert sim_resp.status_code == 200
    payload = sim_resp.json()
    assert payload["source_chunk_id"] == target["id"]
    returned_ids = [c["id"] for c in payload["chunks"]]
    assert target["id"] not in returned_ids
    assert len(returned_ids) >= 1

    # Nonexistent chunk returns 404
    missing = client.get("/api/v1/chunks/nonexistent:fn:1/similar")
    assert missing.status_code == 404
