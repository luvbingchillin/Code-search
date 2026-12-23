"""Targeted regression tests for search operators, multi-language scanning, and safe repo deletion."""

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models.chunk import AstCodeChunk
from app.parser.scanner import CodebaseScanner
from app.services.repo_registry import RepoRegistry, generate_structural_manifest
from app.services.retrieval import parse_search_operators


def test_parse_search_operators_quoted_exact_and_combined_regex():
    """Quoted phrases trigger exact mode cleanly, and /regex/ combines with operators."""
    parsed_quote = parse_search_operators('"verify signature"')
    assert parsed_quote.quoted_phrases == ["verify signature"]
    assert parsed_quote.free_text == "verify signature"
    assert getattr(parsed_quote, "_pure_quoted", False) is True

    parsed_mixed = parse_search_operators('"verify signature" token')
    assert parsed_mixed.quoted_phrases == ["verify signature"]
    assert parsed_mixed.free_text == "token"

    parsed_combo = parse_search_operators(r"lang:py /def\s+send/")
    assert parsed_combo.language == "python"
    assert parsed_combo.regex_pattern == r"def\s+send"

    # Slash commands and URL paths must not be misinterpreted as regex
    parsed_cmd = parse_search_operators("/overview")
    assert parsed_cmd.regex_pattern is None
    parsed_url = parse_search_operators("/api/v1/search")
    assert parsed_url.regex_pattern is None


def test_scanner_extracts_symbols_calls_and_imports_for_ts_go_rust(tmp_path: Path):
    """Multi-language scanner extracts real ClassDef/FunctionDef, calls, imports, and bases."""
    ts_file = tmp_path / "client.ts"
    ts_file.write_text(
        'import { fetchJson } from "./http";\n'
        "\n"
        "export class ApiClient extends BaseClient {\n"
        "  async request(path: string) {\n"
        "    return fetchJson(path);\n"
        "  }\n"
        "}\n"
        "\n"
        "export function buildHeaders(token: string) {\n"
        "  return normalizeHeaders(token);\n"
        "}\n",
        encoding="utf-8",
    )

    go_file = tmp_path / "router.go"
    go_file.write_text(
        'package router\n\nimport "net/http"\n\n'
        "type HttpRouter struct {\n"
        "  prefix string\n"
        "}\n\n"
        "func (r *HttpRouter) ServeHTTP(w http.ResponseWriter) {\n"
        "  dispatchRoute(w)\n"
        "}\n",
        encoding="utf-8",
    )

    rs_file = tmp_path / "engine.rs"
    rs_file.write_text(
        "use std::collections::HashMap;\n\n"
        "pub struct IndexEngine {\n"
        "  entries: HashMap<String, usize>,\n"
        "}\n\n"
        "pub fn search_index(query: &str) -> usize {\n"
        "  score_query(query)\n"
        "}\n",
        encoding="utf-8",
    )

    scanner = CodebaseScanner()
    chunks = scanner.scan_repository(str(tmp_path))
    by_ident = {c.identifier: c for c in chunks}

    assert "ApiClient" in by_ident
    assert by_ident["ApiClient"].ast_node_type == "ClassDef"
    assert "BaseClient" in by_ident["ApiClient"].bases
    assert "./http" in by_ident["ApiClient"].imports
    assert "ApiClient.request" in by_ident
    assert by_ident["ApiClient.request"].ast_node_type == "AsyncFunctionDef"
    assert "fetchJson" in by_ident["ApiClient.request"].calls

    assert "buildHeaders" in by_ident
    assert by_ident["buildHeaders"].ast_node_type == "FunctionDef"
    assert "normalizeHeaders" in by_ident["buildHeaders"].calls

    assert "HttpRouter" in by_ident
    assert by_ident["HttpRouter"].ast_node_type == "ClassDef"
    assert "HttpRouter.ServeHTTP" in by_ident
    assert by_ident["HttpRouter.ServeHTTP"].ast_node_type == "FunctionDef"
    assert "dispatchRoute" in by_ident["HttpRouter.ServeHTTP"].calls

    assert "IndexEngine" in by_ident
    assert by_ident["IndexEngine"].ast_node_type == "ClassDef"
    assert "search_index" in by_ident
    assert by_ident["search_index"].ast_node_type == "FunctionDef"
    assert "score_query" in by_ident["search_index"].calls

    manifest = generate_structural_manifest("polyglot-demo", chunks)
    assert "Python codebase" not in manifest
    assert "TypeScript" in manifest
    assert "Go" in manifest
    assert "Rust" in manifest
    assert "ApiClient" in manifest


@pytest.fixture
def isolated_client(tmp_path: Path, monkeypatch):
    """Create an isolated TestClient with temp DB, registry, and managed upload/clone roots."""
    db_file = tmp_path / "stabilization.db"
    registry_file = tmp_path / "repos_registry.json"
    upload_root = tmp_path / "uploaded_repos"
    clone_root = tmp_path / "cloned_repos"
    upload_root.mkdir()
    clone_root.mkdir()

    from app.api.v1.endpoints import index as index_ep
    from app.api.v1.endpoints import repos as repos_ep

    isolated_registry = RepoRegistry(registry_file=registry_file)
    monkeypatch.setattr(repos_ep, "repo_registry", isolated_registry)
    monkeypatch.setattr(index_ep, "repo_registry", isolated_registry)
    monkeypatch.setattr(index_ep, "UPLOAD_REPOS_ROOT", upload_root)
    monkeypatch.setattr(index_ep, "CLONED_REPOS_ROOT", clone_root)

    settings = Settings(
        vector_db_type="sqlite",
        sqlite_db_path=str(db_file),
        use_mock_embedder=True,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        yield client, tmp_path, upload_root


def test_operator_precedence_regex_error_and_pagination_total(isolated_client):
    """path:/repo: operators override active file_path, invalid regex returns regex_error, and total_results reflects full count."""
    client, tmp_path, _ = isolated_client

    repo_a = tmp_path / "alpha_repo"
    (repo_a / "src").mkdir(parents=True)
    (repo_a / "src" / "auth.py").write_text(
        "def verify_token(tok):\n    return tok.startswith('ok')\n\n"
        "def refresh_token(tok):\n    return tok + '_new'\n",
        encoding="utf-8",
    )
    (repo_a / "src" / "billing.py").write_text(
        "def charge_card(amount):\n    return amount * 100\n",
        encoding="utf-8",
    )

    repo_b = tmp_path / "beta_repo"
    repo_b.mkdir()
    (repo_b / "worker.ts").write_text(
        "export function dispatchJob(jobId: string) {\n  return runWorker(jobId);\n}\n",
        encoding="utf-8",
    )

    r_a = client.post("/api/v1/index", json={"source_dir": str(repo_a), "include_all_languages": True})
    assert r_a.status_code == 200
    r_b = client.post("/api/v1/index", json={"source_dir": str(repo_b), "include_all_languages": True})
    assert r_b.status_code == 200

    # 1. path: operator must override caller's stale file_path
    resp_path = client.post(
        "/api/v1/search",
        json={
            "query": "path:billing.py charge_card",
            "file_path": str(repo_a / "src" / "auth.py"),
            "repo_id": "alpha_repo",
            "top_k": 5,
        },
    )
    assert resp_path.status_code == 200
    data_path = resp_path.json()
    assert len(data_path["chunks"]) >= 1
    assert any("billing.py" in c["filePath"] for c in data_path["chunks"])

    # 2. repo:<other> must not be blocked by caller's active file_path from repo_a
    resp_other = client.post(
        "/api/v1/search",
        json={
            "query": "repo:beta_repo dispatchJob",
            "file_path": str(repo_a),
            "repo_id": "alpha_repo",
            "top_k": 5,
        },
    )
    assert resp_other.status_code == 200
    data_other = resp_other.json()
    assert len(data_other["chunks"]) >= 1
    assert all(c["repoFullName"].lower() == "beta_repo" for c in data_other["chunks"])

    # 3. Invalid regex returns structured regex_error instead of silent empty results
    resp_bad_re = client.post(
        "/api/v1/search",
        json={"query": "/[unclosed/", "search_mode": "regex", "repo_id": "alpha_repo"},
    )
    assert resp_bad_re.status_code == 200
    data_bad_re = resp_bad_re.json()
    assert data_bad_re["chunks"] == []
    assert data_bad_re["regex_error"] is not None

    # 4. total_results reflects full candidate pool even when top_k=1
    resp_page = client.post(
        "/api/v1/search",
        json={"query": "token", "repo_id": "alpha_repo", "top_k": 1, "offset": 0},
    )
    assert resp_page.status_code == 200
    data_page = resp_page.json()
    assert len(data_page["chunks"]) == 1
    assert data_page["total_results"] >= 2

    # 5. GET /repos/{repo_id}/chunks works for non-Python TS repos
    resp_ts_chunks = client.get("/api/v1/repos/beta_repo/chunks")
    assert resp_ts_chunks.status_code == 200
    ts_chunks = resp_ts_chunks.json()
    assert len(ts_chunks) >= 1
    assert any("dispatchJob" in c["identifier"] for c in ts_chunks)


def test_delete_repository_safe_disk_boundary(isolated_client):
    """DELETE /api/v1/repos/{id} deletes managed upload copies on disk, but NEVER deletes external user directories."""
    client, tmp_path, upload_root = isolated_client

    # Case A: External user-owned folder indexed by path
    user_dir = tmp_path / "my_local_project"
    user_dir.mkdir()
    user_file = user_dir / "app.py"
    user_file.write_text("def hello_world():\n    return 'hi'\n", encoding="utf-8")

    idx_local = client.post("/api/v1/index", json={"source_dir": str(user_dir)})
    assert idx_local.status_code == 200
    local_id = idx_local.json()["repo_id"]

    del_local = client.delete(f"/api/v1/repos/{local_id}")
    assert del_local.status_code == 200
    payload_local = del_local.json()
    assert payload_local["repo_id"] == local_id
    assert payload_local["deleted_managed_files"] is False
    # External user folder MUST remain untouched on disk
    assert user_dir.exists() and user_file.exists()
    # Repo is removed from registry
    assert client.get(f"/api/v1/repos/{local_id}").status_code == 404

    # Case B: Managed browser upload copy inside UPLOAD_REPOS_ROOT
    idx_up = client.post(
        "/api/v1/index/upload",
        json={
            "repo_name": "uploaded_ts_app",
            "files": [{"path": "src/main.ts", "content": "export function bootApp() { return 1; }\n"}],
        },
    )
    assert idx_up.status_code == 200
    up_id = idx_up.json()["repo_id"]
    managed_dir = upload_root / up_id
    assert managed_dir.exists()

    del_up = client.delete(f"/api/v1/repos/{up_id}")
    assert del_up.status_code == 200
    payload_up = del_up.json()
    assert payload_up["repo_id"] == up_id
    assert payload_up["deleted_managed_files"] is True
    assert not managed_dir.exists()
    assert client.get(f"/api/v1/repos/{up_id}").status_code == 404

    # Deleting again returns 404
    assert client.delete(f"/api/v1/repos/{up_id}").status_code == 404
