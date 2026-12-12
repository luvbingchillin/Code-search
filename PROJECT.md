# Project Architecture: CodeSeek AI — Local Codebase Research Studio

## Overview
CodeSeek AI is a 100% local-first codebase search, architectural visualization, and browser-based WebGPU AI research workspace. Source code stays strictly on the developer's machine: structural AST ingestion, embeddings, and hybrid search run on a local FastAPI service (`localhost:8000`), while optional neural synthesis runs inside the browser via WebLLM (`@mlc-ai/web-llm`) on WebGPU inside a dedicated Web Worker.

---

## Architecture

### Frontend (`frontend/` — React 19, TypeScript, Vite 6, TailwindCSS v4)
- **Studio Chrome & Shell (`components/studio/`):**
  - `StudioTopbar.tsx`: Unified top bar with repository/group trigger (`Connect Repo`), safe two-step `New Session` reset, single desktop **`Code`** panel toggle (`Ctrl+E`), Light/Dark theme switch, live backend health pill, and split local SLM control (left 1-click `Load` / status button + right caret opening `ModelManagerModal`).
  - `StudioShell.tsx`: Clean 2-pane split workspace (`Chat` canvas + resizable right **`Code`** panel) and simplified mobile 2-tab switcher (`Chat | Code`).
  - `RepoBriefing.tsx`: Minimal empty chat canvas showing either disconnected onboarding (`Connect Repository` + 1-click `Load <Model>`) or a compact active repo/group pill with one-click `Disconnect`, optional GitHub stars/link, and single-row actions (`Load <Model>`, `Explore Code Map`, `Run /overview`).
  - `ResearchFeed.tsx` + `SearchHitCards.tsx`: Live throttled token streaming with `<think>` sanitization, ranked search hit cards with matched line highlights, bold+backtick clickable inline symbols with historical chunk cache, applied operator chips, regex error notices, repo-switch dividers, and per-turn `Audit Trace` links.
  - `ResearchComposer.tsx`: `Codebase | General` mode switcher, slash command menu (`/search`, `/chat`, `/overview`, `/status`, `/help`), and progressive-disclosure `Options` popover (`Hybrid | Exact | Regex`, `Active Repo | All Repos`, clickable filter chips, and Repo Groups).
  - `EvidenceInspector.tsx` + `TraceAuditModal.tsx`: Unified 3-tab **`Code`** panel (`Files | Source | Code Map`) with docked collapsible `Files` sidebar in fullscreen `Source` mode, Back navigation trail, in-code multi-token Find, `Snippet | Full File` toggle with full-file clipboard copy, commit-pinned GitHub deep-links, `Calls` AST relationship drawer (with on-demand Similar Code & GitHub Issues), Code Map Group Member Switcher, and verifiable `.nemotrace` export modal.
- **Viewers & 3D Visualization (`components/viewer/`, `components/strata/`):**
  - `CodeDisplay.tsx`: Multi-language PrismJS syntax highlighting, aligned line gutter, full-line target highlight band, and Prism-tag-aware multi-token Find.
  - `ASTMetadataInspector.tsx` & `RepoFileTree.tsx`: Callers, outgoing calls, class methods, inheritance, imports, and nested `class -> method` repository symbol tree.
  - `StrataCanvas.tsx`: Three.js 4-tier 3D architecture visualization with Light/Dark WebGL theming, drag-threshold (`<= 6px`) building selection, and citation camera focus.
- **Repository & Model Modals (`components/repo/`, `components/model/`):**
  - `ConnectRepoModal.tsx`: Existing repositories (filter, Re-index, 2-step safe Delete), Repo Groups (create, open, exit, delete), and Add Repository (local path, browser folder upload, public GitHub shallow clone with Cancel & elapsed timer).
  - `ModelManagerModal.tsx`: Curated coding SLM shortlist + full WebLLM catalog toggle, GPU/storage fit telemetry, OPFS/IndexedDB cache management, and corrupt-cache recovery.
- **Hooks & Runtime (`hooks/`, `services/`):**
  - `useWebLLM.ts`: `@nemoir/web-runtime` `createWebllmSession()` bridge backed by `workers/webllm.worker.ts`.
  - `useNemoIR.ts` + `nemoRuntimeBridge.ts`: `@nemoir/compiler-wasm` JIT compilation of `workflows/codeRetrieval.nemo` (`SearchingAST -> EnrichCallees -> Synthesizing | EmptyFallback`) with localhost-only `deny http.fetch` policy and `TraceRecorder`.
  - `useReActAgent.ts`: Unified retrieval, live streaming, cancellation feedback, session chunk cache, and per-turn trace snapshots.
  - `apiClient.ts`: Typed HTTP client distinguishing `BackendOfflineError` vs `ApiHttpError`.

### Backend (`backend/` — Python 3.12, FastAPI, Tree-sitter, LanceDB, SQLite FTS5)
- **Parser (`app/parser/`):** Tree-sitter Python AST extractor (`extractor.py`) + multi-language scanner (`scanner.py`) with lightweight top-level symbol, import, base, and call extraction for TypeScript/JS, Go, Rust, Java, C/C++, and C#.
- **Storage & Retrieval (`app/vector_store/`, `app/services/`):** LanceDB columnar vector store + SQLite fallback + SQLite FTS5 BM25/exact/regex index fused via Reciprocal Rank Fusion (`retrieval.py`), supporting inline operators (`repo:`, `repo:*`, `path:`, `-path:`, `lang:`, `type:`, `"exact"`, `/regex/`), structured `regex_error` reporting, and multi-repo round-robin interleaving.
- **Endpoints (`app/api/v1/endpoints/`):** `/health`, `/search`, `/entity/{identifier}`, `/chunks/{id}`, `/chunks/{id}/similar` (semantic vector neighbors), `/index`, `/index/upload`, `/index/github` (enriches `github_meta` + pinned commit SHA), `/repos`, `DELETE /repos/{id}` (safe disk boundary limited strictly to managed `uploaded_repos/` & `cloned_repos/`), `/repos/{id}/github-status` (upstream HEAD freshness check), `/repos/{id}/chunks`, `/repos/{id}/tree`, `/repos/{id}/manifest`, `/repos/{id}/file`, `/repos/{id}/strata-graph`, and `/github/search`, `/github/repos/{owner}/{repo}`, `/github/repos/{owner}/{repo}/issues` (read-only TTL-cached GitHub REST API v3 proxy with optional `APP_GITHUB_TOKEN`).

### Showcase (`showcase/`)
- Standalone marketing/landing website built in React 19 + TailwindCSS v4 with Neo-Tactile Editorial Brutalism styling (strictly isolated from `frontend/`).

---

## Verification Commands
```bash
# Backend Pytest suite
pytest backend/app/tests -q

# Frontend TypeScript check + Vite production build
npm --prefix frontend run build

# Frontend Vitest suite
npm --prefix frontend test -- --run

# Showcase Vitest suite
npm --prefix showcase test -- --run
```
