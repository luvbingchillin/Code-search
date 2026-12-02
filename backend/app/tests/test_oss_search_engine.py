"""Tests for Open-Source Code Search Engine features: FTS5 BM25, exact/regex, operators, multi-lang, and GitHub cloning."""

from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.api.v1.endpoints.index import parse_github_repo_spec
from app.core.embedding import MockEmbeddingModel
from app.main import create_app
from app.models.chunk import AstCodeChunk
from app.parser.scanner import CodebaseScanner
from app.services.ingestion import VectorIngestionService
from app.services.retrieval import RetrievalService, parse_search_operators
from app.vector_store.fts_index import SQLiteFTSIndex
from app.vector_store.sqlite_store import SQLiteVectorStore


def test_parse_search_operators_extracts_facets_quotes_and_regex():
    parsed = parse_search_operators('repo:requests,flask path:api/ -path:tests lang:ts type:fn "Connection aborted"')
    assert parsed.repo_ids == ["requests", "flask"]
    assert parsed.path_filter == "api/"
    assert parsed.exclude_paths == ["tests"]
    assert parsed.language == "typescript"
    assert parsed.ast_node_type == "FunctionDef"
    assert parsed.quoted_phrases == ["Connection aborted"]
    assert "Connection aborted" in parsed.free_text

    regex_parsed = parse_search_operators("/async def fetch_.*/")
    assert regex_parsed.regex_pattern == "async def fetch_.*"


def test_multilang_repository_scanner_indexes_python_typescript_markdown(tmp_path: Path):
    (tmp_path / "app.py").write_text(
        "MAX_RETRIES = 3\n\ndef fetch_items(limit: int):\n    return []\n",
        encoding="utf-8",
    )
    (tmp_path / "client.ts").write_text(
        "export async function sendRequest(url: string) {\n  return fetch(url);\n}\n",
        encoding="utf-8",
    )
    (tmp_path / "README.md").write_text(
        "# My OSS Library\n\nConfigure retry backoff with MAX_RETRIES.\n",
        encoding="utf-8",
    )
    (tmp_path / "package-lock.json").write_text('{"lockfileVersion": 3}', encoding="utf-8")

    scanner = CodebaseScanner()
    files = scanner.find_repository_files(str(tmp_path))
    basenames = {Path(f).name for f in files}
    assert {"app.py", "client.ts", "README.md"}.issubset(basenames)
    assert "package-lock.json" not in basenames

    chunks = scanner.scan_repository(str(tmp_path), repo_root=str(tmp_path))
    langs = {c.language for c in chunks}
    assert {"python", "typescript", "markdown"}.issubset(langs)
    idents = {c.identifier for c in chunks}
    assert "fetch_items" in idents
    assert "MAX_RETRIES" in idents
    assert "sendRequest" in idents


def test_hybrid_fts5_exact_regex_and_multi_repo_search(tmp_path: Path):
    store = SQLiteVectorStore(":memory:")
    store.initialize()
    fts = SQLiteFTSIndex(":memory:")
    embedder = MockEmbeddingModel(dimension=16)

    c1 = AstCodeChunk(
        id="repo_a/http.py:dispatch:10",
        filePath="src/http.py",
        fileName="http.py",
        astNodeType="FunctionDef",
        identifier="dispatch",
        startLine=10,
        endLine=15,
        code='def dispatch(req):\n    if req.broken:\n        raise RuntimeError("Connection aborted by peer")\n    return 200\n',
        repoFullName="repo_a",
        language="python",
    )
    c2 = AstCodeChunk(
        id="repo_b/handler.ts:handleAuth:1",
        filePath="web/handler.ts",
        fileName="handler.ts",
        astNodeType="Block",
        identifier="handleAuth",
        startLine=1,
        endLine=4,
        code='export function handleAuth(token: string) {\n  const hdr = "X-Forwarded-For";\n  return token.length > 0;\n}\n',
        repoFullName="repo_b",
        language="typescript",
    )
    c3 = AstCodeChunk(
        id="repo_b/tests/test_handler.py:test_auth:1",
        filePath="tests/test_handler.py",
        fileName="test_handler.py",
        astNodeType="FunctionDef",
        identifier="test_auth",
        startLine=1,
        endLine=2,
        code='def test_auth():\n    assert handleAuth("tok")\n',
        repoFullName="repo_b",
        language="python",
    )

    ingestor = VectorIngestionService(embedder=embedder, vector_store=store, fts_index=fts)
    ingestor.ingest_chunks([c1], repo_id="repo_a")
    ingestor.ingest_chunks([c2, c3], repo_id="repo_b")

    retrieval = RetrievalService(vector_store=store, embedder=embedder, fts_index=fts)

    # 1. Exact quoted string search across all repos
    exact_resp = retrieval.search_semantic('"Connection aborted by peer"', repo_id="__all__", search_mode="exact")
    assert exact_resp.total_results == 1
    assert exact_resp.chunks[0].identifier == "dispatch"
    assert exact_resp.chunks[0].matchLines
    assert exact_resp.chunks[0].matchLines[0].lineNumber == 12
    assert exact_resp.chunks[0].matchLines[0].matchSpans

    # 2. Regex search on TypeScript block across all repos
    regex_resp = retrieval.search_semantic(r"X-Forwarded-\w+", repo_id="__all__", search_mode="regex")
    assert regex_resp.total_results == 1
    assert regex_resp.chunks[0].identifier == "handleAuth"
    assert regex_resp.chunks[0].language == "typescript"

    # 3. Path exclusion & language operator in hybrid mode
    op_resp = retrieval.search_semantic("handleAuth -path:tests lang:ts", repo_id="__all__", search_mode="hybrid")
    assert op_resp.total_results == 1
    assert op_resp.chunks[0].filePath == "web/handler.ts"

    # 4. Repo Group comma-separated scoping isolates group members from unrelated repos
    c4 = AstCodeChunk(
        id="repo_c/other.py:handleAuth:1",
        filePath="other.py",
        fileName="other.py",
        astNodeType="FunctionDef",
        identifier="handleAuth",
        startLine=1,
        endLine=2,
        code="def handleAuth():\n    return 'unrelated'\n",
        repoFullName="repo_c",
        language="python",
    )
    ingestor.ingest_chunks([c4], repo_id="repo_c")

    group_resp = retrieval.search_semantic("handleAuth", repo_id="repo_a,repo_b", search_mode="exact")
    group_repos = {c.repoFullName for c in group_resp.chunks}
    assert "repo_b" in group_repos
    assert "repo_c" not in group_repos

    group_exact = retrieval.search_exact("handleAuth", repo_id="repo_a,repo_b")
    assert all(c.repoFullName in ("repo_a", "repo_b") for c in group_exact.chunks)
    assert any(c.repoFullName == "repo_b" for c in group_exact.chunks)


def test_parse_github_repo_spec_and_endpoint_validation():
    owner, repo, url = parse_github_repo_spec("https://github.com/pallets/flask")
    assert (owner, repo, url) == ("pallets", "flask", "https://github.com/pallets/flask.git")

    owner2, repo2, url2 = parse_github_repo_spec("tiangolo/fastapi")
    assert (owner2, repo2, url2) == ("tiangolo", "fastapi", "https://github.com/tiangolo/fastapi.git")

    with pytest.raises(ValueError):
        parse_github_repo_spec("https://evil.example.com/foo/bar")

    app = create_app(vector_store=SQLiteVectorStore(":memory:"), embedder=MockEmbeddingModel(dimension=16))
    with TestClient(app) as client:
        bad = client.post("/api/v1/index/github", json={"repo_url": "file:///etc/passwd"})
        assert bad.status_code == 400
