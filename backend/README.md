# CodeSeek AI Retrieval & Ingestion Backend

Offline Python FastAPI ingestion, indexing, and hybrid search backend for **CodeSeek AI**.

## Modules

- `app.models`: Pydantic V2 data models (`AstCodeChunk`, `AstNodeType`) matching the frontend TypeScript contract.
- `app.parser`: Tree-sitter Python (`PythonAstExtractor`) and TypeScript/JavaScript (`TypeScriptAstExtractor`) AST extractors plus multi-language directory scanner (`CodebaseScanner`) supporting lightweight top-level symbol, import, base, and call extraction for Go, Rust, Java, C/C++, and C#.
- `app.vector_store`: Columnar LanceDB vector store (`lance_store.py`), thread-safe SQLite fallback vector store (`sqlite_store.py`), and WAL-mode SQLite FTS5 BM25/exact/regex full-text index with persistent Strata graph cache (`fts_index.py`).
- `app.services`: Batched & incremental hash-diff ingestion (`ingestion.py`), RRF hybrid retrieval with inline filter operators, ReDoS-hardened regex validation, and semantic similar-chunk lookup (`retrieval.py`), SQLite workspace conversation store (`workspace_store.py`), thread-safe repository registry & language-aware architecture manifests (`repo_registry.py`), TTL-cached read-only GitHub REST API v3 client (`github_client.py`), and 4-layer Tarjan SCC + topological condensation dependency builder (`strata.py`).
- `app.api.v1.endpoints`: FastAPI routers for `/health`, `/search`, `/entity/{identifier}`, `/chunks/{id}`, `/chunks/{id}/similar`, `/index`, `/index/upload`, `/index/github`, `/repos` (including safe `DELETE /api/v1/repos/{repo_id}` and `/repos/{repo_id}/github-status`), `/workspace/conversation`, `/llm/*` (local proxy for Ollama / LM Studio / OpenAI-compatible endpoints), and `/github/*` (public repo discovery, metadata, and symbol-related issues).

## Running the Server

From the repository root:
```bash
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```
*(For backend development auto-reload without watching `backend/data/cloned_repos/`, append `--reload --reload-dir backend/app`.)*

## Running Tests

From the repository root:
```bash
pytest backend/app/tests -q
```
