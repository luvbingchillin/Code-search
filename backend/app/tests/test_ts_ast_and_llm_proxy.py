"""Tests for Phase 2 (Local Ollama / OpenAI-compatible LLM Proxy) and
Phase 3 (Tree-sitter TypeScript/JavaScript AST Parity + Relative Import Graph Edges)."""

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.parser.scanner import CodebaseScanner
from app.parser.ts_extractor import TypeScriptAstExtractor
from app.services.strata import build_strata_graph


class TestTypeScriptAstExtractor:
    def test_extracts_ts_classes_methods_interfaces_and_async_functions(self):
        source = '''
import { BaseClient } from '../core/client';
import { formatError } from './utils.js';

/** Configuration contract for API clients. */
export interface ClientOptions {
  baseUrl: string;
  retries?: number;
}

/** Handles HTTP requests with retry logic. */
export class ApiClient extends BaseClient {
  async fetchUsers(limit: number = 10): Promise<string[]> {
    const res = await this.sendRequest('/users');
    return formatUsers(res, limit);
  }

  private normalize = (raw: string) => raw.trim();
}

export async function bootstrapApp(opts: ClientOptions) {
  const client = new ApiClient(opts);
  return client.fetchUsers(20);
}
'''
        extractor = TypeScriptAstExtractor()
        assert extractor.is_available
        chunks = extractor.parse_source(source, file_path="src/api/client.ts")
        by_id = {c.identifier: c for c in chunks}

        assert "ClientOptions" in by_id
        assert by_id["ClientOptions"].astNodeType == "ClassDef"
        assert by_id["ClientOptions"].docstring == "Configuration contract for API clients."
        assert by_id["ClientOptions"].language == "typescript"

        assert "ApiClient" in by_id
        assert by_id["ApiClient"].astNodeType == "ClassDef"
        assert "BaseClient" in by_id["ApiClient"].bases

        assert "ApiClient.fetchUsers" in by_id
        assert by_id["ApiClient.fetchUsers"].astNodeType == "AsyncFunctionDef"
        assert "sendRequest" in by_id["ApiClient.fetchUsers"].calls
        assert "formatUsers" in by_id["ApiClient.fetchUsers"].calls

        assert "ApiClient.normalize" in by_id
        assert by_id["ApiClient.normalize"].astNodeType == "FunctionDef"

        assert "bootstrapApp" in by_id
        assert by_id["bootstrapApp"].astNodeType == "AsyncFunctionDef"
        assert "ApiClient" in by_id["bootstrapApp"].calls
        assert "client.fetchUsers" in by_id["bootstrapApp"].calls
        assert "../core/client" in by_id["bootstrapApp"].imports
        assert "./utils.js" in by_id["bootstrapApp"].imports

    def test_extracts_tsx_react_memo_components_and_jsx_calls(self):
        source = '''
import React from 'react';
import { CodeMapPanel } from '../strata/CodeMapPanel';
import { useTheme } from '../../hooks/useTheme';

/** Top-level workspace shell component. */
export const WorkspaceView: React.FC<{ repoId: string }> = React.memo(({ repoId }) => {
  const theme = useTheme();
  return (
    <div className={theme}>
      <CodeMapPanel repoId={repoId} />
    </div>
  );
});
'''
        extractor = TypeScriptAstExtractor()
        chunks = extractor.parse_source(source, file_path="src/components/WorkspaceView.tsx")
        by_id = {c.identifier: c for c in chunks}

        assert "WorkspaceView" in by_id
        comp = by_id["WorkspaceView"]
        assert comp.astNodeType == "FunctionDef"
        assert comp.docstring == "Top-level workspace shell component."
        assert "useTheme" in comp.calls
        assert "CodeMapPanel" in comp.calls
        assert "div" not in comp.calls

    def test_extracts_anonymous_default_export_functions_and_arrows(self):
        extractor = TypeScriptAstExtractor()
        chunks_fn = extractor.parse_source(
            "export default function (req: Request) { return handleReq(req); }\n",
            file_path="pages/DashboardPage.tsx",
        )
        assert len(chunks_fn) == 1
        assert chunks_fn[0].identifier == "DashboardPage"
        assert chunks_fn[0].astNodeType == "FunctionDef"
        assert "handleReq" in chunks_fn[0].calls

        chunks_arrow = extractor.parse_source(
            "export default async (id: string) => fetchItem(id);\n",
            file_path="api/getItem.ts",
        )
        assert len(chunks_arrow) == 1
        assert chunks_arrow[0].identifier == "getItem"
        assert chunks_arrow[0].astNodeType == "AsyncFunctionDef"
        assert "fetchItem" in chunks_arrow[0].calls

    def test_scanner_uses_ts_extractor_and_strata_resolves_relative_imports(self, tmp_path: Path):
        (tmp_path / "src" / "hooks").mkdir(parents=True)
        (tmp_path / "src" / "components").mkdir(parents=True)

        (tmp_path / "src" / "hooks" / "useTheme.ts").write_text(
            "export function useTheme() { return 'dark'; }\n",
            encoding="utf-8",
        )
        (tmp_path / "src" / "components" / "App.tsx").write_text(
            "import { useTheme } from '../hooks/useTheme';\n"
            "export const App = () => { const t = useTheme(); return <main>{t}</main>; };\n",
            encoding="utf-8",
        )

        scanner = CodebaseScanner()
        chunks = scanner.scan_repository(str(tmp_path))
        idents = {c.identifier for c in chunks}
        assert {"useTheme", "App"}.issubset(idents)

        graph = build_strata_graph(chunks, "ts-demo")
        assert len(graph.modules) == 2
        edge_pairs = {(e.source, e.target) for e in graph.moduleEdges}
        assert ("src/components/App.tsx", "src/hooks/useTheme.ts") in edge_pairs
        tier_by_mod = {m.id: m.tier for m in graph.modules}
        assert tier_by_mod["src/components/App.tsx"] > tier_by_mod["src/hooks/useTheme.ts"]


class TestExternalLlmProxyEndpoints:
    def test_rejects_invalid_base_url(self):
        client = TestClient(app)
        resp = client.post("/api/v1/llm/models", json={"base_url": "ftp://evil.local"})
        assert resp.status_code == 400
        assert "Invalid base_url" in resp.json()["detail"]

    def test_blocks_cloud_metadata_host_and_normalizes_chat_completions_suffix(self):
        client = TestClient(app)
        blocked = client.post(
            "/api/v1/llm/models",
            json={"base_url": "http://169.254.169.254/latest/meta-data"},
        )
        assert blocked.status_code == 400
        assert "Blocked base_url host" in blocked.json()["detail"]

        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = {"data": [{"id": "qwen2.5-coder:7b"}]}
        fake_client = MagicMock()
        fake_client.get = AsyncMock(return_value=fake_resp)
        fake_cm = MagicMock()
        fake_cm.__aenter__ = AsyncMock(return_value=fake_client)
        fake_cm.__aexit__ = AsyncMock(return_value=False)

        with patch("app.api.v1.endpoints.llm.httpx.AsyncClient", return_value=fake_cm):
            resp = client.post(
                "/api/v1/llm/models",
                json={"base_url": "http://localhost:11434/v1/chat/completions"},
            )
        assert resp.status_code == 200
        fake_client.get.assert_awaited_once()
        called_url = fake_client.get.call_args[0][0]
        assert called_url == "http://localhost:11434/v1/models"

    def test_lists_models_from_openai_compatible_endpoint(self):
        client = TestClient(app)
        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.json.return_value = {
            "data": [{"id": "qwen2.5-coder:7b"}, {"id": "llama3.2:latest"}]
        }

        fake_client = MagicMock()
        fake_client.get = AsyncMock(return_value=fake_resp)
        fake_cm = MagicMock()
        fake_cm.__aenter__ = AsyncMock(return_value=fake_client)
        fake_cm.__aexit__ = AsyncMock(return_value=False)

        with patch("app.api.v1.endpoints.llm.httpx.AsyncClient", return_value=fake_cm):
            resp = client.post(
                "/api/v1/llm/models",
                json={"base_url": "http://localhost:11434/v1"},
            )

        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is True
        assert data["models"] == ["qwen2.5-coder:7b", "llama3.2:latest"]

    def test_proxies_non_streaming_chat_completion(self):
        import json

        client = TestClient(app)
        body_bytes = json.dumps(
            {"choices": [{"message": {"content": "Session.send dispatches HTTP requests."}}]}
        ).encode("utf-8")

        async def _aiter_bytes():
            yield body_bytes

        fake_resp = MagicMock()
        fake_resp.status_code = 200
        fake_resp.aiter_bytes = _aiter_bytes

        fake_stream_cm = MagicMock()
        fake_stream_cm.__aenter__ = AsyncMock(return_value=fake_resp)
        fake_stream_cm.__aexit__ = AsyncMock(return_value=False)

        fake_client = MagicMock()
        fake_client.stream = MagicMock(return_value=fake_stream_cm)
        fake_cm = MagicMock()
        fake_cm.__aenter__ = AsyncMock(return_value=fake_client)
        fake_cm.__aexit__ = AsyncMock(return_value=False)

        with patch("app.api.v1.endpoints.llm.httpx.AsyncClient", return_value=fake_cm):
            resp = client.post(
                "/api/v1/llm/chat",
                json={
                    "base_url": "http://localhost:11434/v1",
                    "model": "qwen2.5-coder:7b",
                    "messages": [{"role": "user", "content": "Explain Session.send"}],
                    "stream": False,
                },
            )

        assert resp.status_code == 200
        assert resp.json()["content"] == "Session.send dispatches HTTP requests."
