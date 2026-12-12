# CodeSeek AI Retrieval & Ingestion Backend

Offline Python FastAPI ingestion, indexing, and hybrid search backend for **CodeSeek AI**.

## Modules

- `app.models`: Pydantic V2 data models (`AstCodeChunk`, `AstNodeType`) matching the frontend TypeScript contract.
- `app.parser`: Tree-sitter Python AST extractor (`PythonAstExtractor`) and multi-language directory scanner (`CodebaseScanner`) supporting Python AST extraction plus lightweight top-level symbol, import, base, and call extraction for TypeScript/JavaScript, Go, Rust, Java, C/C++, and C#.
- `app.vector_store`: Columnar LanceDB vector store (`lance_store.py`), SQLite fallback vector store (`sqlite_store.py`), and SQLite FTS5 BM25/exact/regex full-text index (`fts_index.py`).
- `app.services`: Batched ingestion (`ingestion.py`), RRF hybrid retrieval with inline filter operators, regex error validation, and semantic similar-chunk lookup (`retrieval.py`), thread-safe repository registry & language-aware architecture manifests (`repo_registry.py`), TTL-cached read-only GitHub REST API v3 client (`github_client.py`), and 4-tier 3D Strata dependency layout builder (`strata.py`).
- `app.api.v1.endpoints`: FastAPI routers for `/health`, `/search`, `/entity/{identifier}`, `/chunks/{id}`, `/chunks/{id}/similar`, `/index`, `/index/upload`, `/index/github`, `/repos` (including safe `DELETE /api/v1/repos/{repo_id}` and `/repos/{repo_id}/github-status`), and `/github/*` (public repo discovery, metadata, and symbol-related issues).

## Running the Server

From the repository root:
```bash
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

## Running Tests

From the repository root:
```bash
pytest backend/app/tests -q
```
