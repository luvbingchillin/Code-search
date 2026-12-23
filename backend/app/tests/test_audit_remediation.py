"""Regression tests for full-stack audit remediation across security, FTS5 ranking,
regex safety, parser resilience, and Strata graph precision."""

from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.models.chunk import AstCodeChunk
from app.parser.extractor import PythonAstExtractor
from app.parser.ts_extractor import TypeScriptAstExtractor
from app.services.github_client import GitHubApiClient
from app.services.retrieval import RetrievalService
from app.services.strata import build_strata_graph
from app.vector_store.fts_index import SQLiteFTSIndex
from app.vector_store.sqlite_store import SQLiteVectorStore


class _StubEmbedder:
    dimension = 8

    def embed_query(self, text: str):
        return [0.1] * self.dimension

    def embed_documents(self, texts):
        return [[0.1] * self.dimension for _ in texts]


class TestLlmProxySecurityHardening:
    def test_blocks_ipv6_mapped_and_ula_metadata_and_self_port(self):
        client = TestClient(app)
        for bad_url in [
            "http://[::ffff:169.254.169.254]/v1",
            "http://[fd00:ec2::254]/v1",
            "http://127.0.0.1:8000/v1",
            "http://localhost:8000/v1",
        ]:
            resp = client.post("/api/v1/llm/models", json={"base_url": bad_url})
            assert resp.status_code == 400, f"Expected 400 for {bad_url}, got {resp.status_code}"

    def test_ollama_tags_fallback_omits_auth_header_for_non_loopback(self):
        client = TestClient(app)
        resp_404 = MagicMock()
        resp_404.status_code = 404
        resp_tags = MagicMock()
        resp_tags.status_code = 200
        resp_tags.json.return_value = {"models": [{"name": "llama3"}]}

        seen_calls = []

        async def fake_get(url, headers=None, **kwargs):
            seen_calls.append((url, dict(headers or {})))
            if url.endswith("/models"):
                return resp_404
            return resp_tags

        fake_client = MagicMock()
        fake_client.get = AsyncMock(side_effect=fake_get)
        fake_cm = MagicMock()
        fake_cm.__aenter__ = AsyncMock(return_value=fake_client)
        fake_cm.__aexit__ = AsyncMock(return_value=False)

        with (
            patch("app.api.v1.endpoints.llm.httpx.AsyncClient", return_value=fake_cm),
            patch(
                "app.api.v1.endpoints.llm.socket.getaddrinfo",
                return_value=[(2, 1, 6, "", ("93.184.216.34", 443))],
            ),
        ):
            resp = client.post(
                "/api/v1/llm/models",
                json={"base_url": "https://example.com/v1", "api_key": "sk-secret"},
            )

        assert resp.status_code == 200
        assert len(seen_calls) == 2
        assert "Authorization" in seen_calls[0][1]
        assert "Authorization" not in seen_calls[1][1]


class TestFts5RankingAndWildcardEscaping:
    def test_bm25_seven_column_weights_rank_identifier_above_filepath(self):
        fts = SQLiteFTSIndex(db_path=":memory:")
        c_ident = AstCodeChunk(
            id="core/net.py:dispatch_packet:1",
            filePath="core/net.py",
            fileName="net.py",
            astNodeType="FunctionDef",
            identifier="dispatch_packet",
            startLine=1,
            endLine=3,
            code="def dispatch_packet(buf):\n    return buf\n",
            docstring="Handles packets.",
            repoFullName="demo",
        )
        c_path = AstCodeChunk(
            id="dispatch_packet/readme_helper.py:noop:1",
            filePath="dispatch_packet/readme_helper.py",
            fileName="readme_helper.py",
            astNodeType="FunctionDef",
            identifier="noop",
            startLine=1,
            endLine=3,
            code="def noop():\n    return None\n",
            docstring="Mentioned dispatch_packet once.",
            repoFullName="demo",
        )
        fts.upsert_chunks([c_path, c_ident])
        assert fts._fts5_available is True
        results = fts.search_bm25("dispatch_packet", top_k=5, repo_ids=["demo"])
        assert len(results) == 2
        assert results[0].identifier == "dispatch_packet"
        fts.close()

    def test_like_wildcards_are_escaped_in_fts_and_sqlite_exact(self):
        fts = SQLiteFTSIndex(db_path=":memory:")
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()

        c_exact = AstCodeChunk(
            id="app_v1.py:get_x:1",
            filePath="app_v1.py",
            fileName="app_v1.py",
            astNodeType="FunctionDef",
            identifier="get_x",
            startLine=1,
            endLine=2,
            code="def get_x():\n    return 1\n",
            repoFullName="demo",
        )
        c_false_pos = AstCodeChunk(
            id="appXv1.py:getZx:1",
            filePath="appXv1.py",
            fileName="appXv1.py",
            astNodeType="FunctionDef",
            identifier="getZx",
            startLine=1,
            endLine=2,
            code="def getZx():\n    return 2\n",
            repoFullName="demo",
        )
        fts.upsert_chunks([c_exact, c_false_pos])
        vs.add_chunks([c_exact, c_false_pos], [[0.1] * 8, [0.1] * 8])

        fts_hits = fts.search_exact_or_regex("get_x", top_k=10, repo_ids=["demo"], file_path="app_v1.py")
        assert [c.identifier for c in fts_hits] == ["get_x"]

        vs_hits = vs.search_exact("get_x", repo_id="demo")
        assert [c.identifier for c in vs_hits] == ["get_x"]
        fts.close()


class TestRegexSafetyAndGitHubSanitization:
    def test_regex_with_operator_brackets_and_redos_never_raises(self):
        fts = SQLiteFTSIndex(db_path=":memory:")
        vs = SQLiteVectorStore(db_path=":memory:", dimension=8)
        vs.initialize()
        chunk = AstCodeChunk(
            id="src/app.py:get_x:1",
            filePath="src/app.py",
            fileName="app.py",
            astNodeType="FunctionDef",
            identifier="get_x",
            startLine=1,
            endLine=2,
            code="def get_x():\n    return 1\n",
            repoFullName="demo",
        )
        fts.upsert_chunks([chunk])
        vs.add_chunks([chunk], [[0.1] * 8])

        svc = RetrievalService(vector_store=vs, embedder=_StubEmbedder(), fts_index=fts)

        # Operator has unmatched '[' in path:, must not crash highlight compilation
        res_op = svc.search_semantic(
            "path:src/app[0 get_x", top_k=5, repo_id="demo", search_mode="regex"
        )
        assert res_op.regex_error is None

        # Nested quantifier ReDoS pattern must be rejected cleanly
        res_redos = svc.search_semantic(
            "(a+)+b", top_k=5, repo_id="demo", search_mode="regex"
        )
        assert res_redos.regex_error is not None
        assert "quantifier" in res_redos.regex_error.lower()
        fts.close()

    def test_github_issue_search_strips_injected_qualifiers(self):
        gh = GitHubApiClient()
        captured_params = {}

        def fake_request(path, params=None):
            captured_params.update(params or {})
            return {"items": []}, 60

        with patch.object(gh, "_request_json", side_effect=fake_request):
            gh.search_repo_issues("owner", "repo", "repo:evil/other is:closed auth bug")

        q = captured_params.get("q", "")
        assert "repo:owner/repo" in q
        assert "repo:evil/other" not in q
        assert "is:closed" not in q
        assert "auth bug" in q


class TestParserAndStrataPrecision:
    def test_python_extractor_handles_non_utf8_and_rf_docstring(self):
        extractor = PythonAstExtractor()
        raw = (
            b'def parse_raw():\n'
            b'    rf"""Raw formatted docstring with caf\xe9."""\n'
            b'    return 1\n'
        )
        chunks = extractor.extract_chunks(raw, file_path="latin.py", file_name="latin.py")
        assert len(chunks) == 1
        assert chunks[0].identifier == "parse_raw"
        assert chunks[0].docstring is not None
        assert not chunks[0].docstring.startswith(('r', 'f', '"'))
        assert "Raw formatted docstring" in chunks[0].docstring

    def test_ts_extractor_handles_class_expressions_and_default_class(self):
        extractor = TypeScriptAstExtractor()
        src = (
            "export const DynamicWidget = class {\n"
            "  render() { return draw(); }\n"
            "};\n"
            "export default class {\n"
            "  init() { return boot(); }\n"
            "}\n"
        )
        chunks = extractor.parse_source(src, file_path="src/widgets/Panel.ts")
        idents = {c.identifier for c in chunks}
        assert "DynamicWidget" in idents
        assert "DynamicWidget.render" in idents
        assert "Panel" in idents
        assert "Panel.init" in idents

    def test_strata_suppresses_ambiguous_zero_import_calls_and_resolves_python_relative_imports(self):
        chunks = [
            AstCodeChunk(
                id="pkg/a.py:run:1",
                filePath="pkg/a.py",
                fileName="a.py",
                astNodeType="FunctionDef",
                identifier="run",
                startLine=1,
                endLine=2,
                code="def run():\n    return 1\n",
            ),
            AstCodeChunk(
                id="pkg/b.py:run:1",
                filePath="pkg/b.py",
                fileName="b.py",
                astNodeType="FunctionDef",
                identifier="run",
                startLine=1,
                endLine=2,
                code="def run():\n    return 2\n",
            ),
            AstCodeChunk(
                id="pkg/caller.py:entry:1",
                filePath="pkg/caller.py",
                fileName="caller.py",
                astNodeType="FunctionDef",
                identifier="entry",
                startLine=1,
                endLine=3,
                code="def entry():\n    return run()\n",
                calls=["run"],
                imports=[],
            ),
            AstCodeChunk(
                id="pkg/sub/utils.py:helper:1",
                filePath="pkg/sub/utils.py",
                fileName="utils.py",
                astNodeType="FunctionDef",
                identifier="helper",
                startLine=1,
                endLine=2,
                code="def helper():\n    return 3\n",
            ),
            AstCodeChunk(
                id="pkg/sub/app.py:main:1",
                filePath="pkg/sub/app.py",
                fileName="app.py",
                astNodeType="FunctionDef",
                identifier="main",
                startLine=1,
                endLine=3,
                code="from .utils import helper\ndef main():\n    return helper()\n",
                calls=["helper"],
                imports=[".utils"],
            ),
        ]
        graph = build_strata_graph(chunks, "precision-demo")
        edge_pairs = {(e.source, e.target) for e in graph.edges}
        # Ambiguous 0-import call to `run` must NOT guess pkg/a.py or pkg/b.py
        assert ("pkg/caller.py:entry:1", "pkg/a.py:run:1") not in edge_pairs
        assert ("pkg/caller.py:entry:1", "pkg/b.py:run:1") not in edge_pairs
        # Relative import `.utils` must resolve cleanly to pkg/sub/utils.py
        assert ("pkg/sub/app.py:main:1", "pkg/sub/utils.py:helper:1") in edge_pairs
