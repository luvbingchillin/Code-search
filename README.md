# Generative Code Retrieval: Search Engine for Open Source Software

An autonomous, local-first developer onboarding and research workbench that indexes, maps, searches, and explains multi-language codebases with optional browser WebGPU AI, local Ollama / LM Studio, and `AGENT_CONTEXT.md` context export.

This project evolved from the CodeOrient baseline to solve its three critical flaws: semantic fragmentation, cloud latency, and lack of data privacy.

## Features

- **Local-First Architecture with Optional Network Integrations**: Core indexing, search, architecture mapping, and WebGPU/Ollama inference run entirely on your machine (`localhost:8000` + browser Web Worker) with zero required cloud accounts or API keys. The browser retrieval workflow enforces a declarative NemoIR `deny http.fetch` policy restricted to local/relative URLs. *(Optional features—such as public GitHub repo discovery/cloning, public symbol issue lookup, and user-configured OpenAI API endpoints—make network calls only when explicitly invoked.)*
- **Flexible Local AI: Browser WebGPU SLMs (`@nemoir/web-runtime`) + Ollama / LM Studio / OpenAI-Compatible API**:
  - **Browser WebGPU**: Powered by `@nemoir/web-runtime`'s `createWebllmSession()` in a dedicated Web Worker (`webllm.worker.ts`) with curated coding models (`Qwen2.5-Coder` `0.5B` / `1.5B` default / `3B` / `7B`, `Llama-3.2-3B-Instruct`, `Phi-3.5-mini-instruct`), hardware fit probing, OPFS cache management, and corrupt-shard recovery (`retryLoad`).
  - **Local Ollama / LM Studio & OpenAI-Compatible Proxy**: Connect stronger local models (e.g., `qwen2.5-coder:7b` / `14b` via Ollama on `localhost:11434` or LM Studio on `localhost:1234`) or an OpenAI-compatible API routed through `/api/v1/llm/*` with SSRF guards and session-only API key handling.
- **Structural AST-Driven Multi-Language Ingestion**: Tree-sitter AST parsers for **Python** (`tree-sitter-python`) and **TypeScript / JavaScript** (`tree-sitter-typescript`, `tree-sitter-javascript`) extracting complete functions, methods, classes, decorators, base classes, imports, and call edges—plus structural symbol extraction for Go, Rust, Java, C/C++, C#, Markdown, YAML, JSON, SQL, and Shell.
- **Index-Time Architecture Manifests & Persistent Workspace Memory**:
  - Pre-computed architectural summaries stored per repository for instant (`< 5ms`) `/overview` retrieval.
  - Per-repository and per-group conversation threads persist in local SQLite (`data/workspace.db`), Strata architecture graphs cache persistently in SQLite (`repo_strata_cache`), and UI preferences + per-repo `↑↓` query history persist across reloads.
- **Build-Time Precompiled NemoIR Workflows & Verified Audit Traces**:
  - Custom Vite plugin (`vite-plugin-nemoir.ts`) precompiles `codeRetrieval.nemo` and `explainMatches.nemo` at build/dev/test time via `@nemoir/compiler-wasm` (shipping zero runtime WASM to the browser) with canonical `sha256:` IR provenance.
  - `@nemoir/web-runtime` `WorkflowAgent` executes conditional retrieval/explanation stages with `modelOutputValidators` grounding retries (`maxModelRetries: 1`) and captures live-verified `.nemotrace` audit archives (`verifyArchive()`).
- **Research Notes & `AGENT_CONTEXT.md` / `Human Brief` Export**: Pin code definitions (with exact line coordinates + callers/callees), call-chain traces, and AI answers into a per-repo **Notes** drawer with developer annotations, live token budget estimates, and one-click Markdown export tailored for coding agents (`AGENT_CONTEXT.md`) or teammates (`onboarding-notes.md`).
- **GitHub REST API Discovery, Deep-Links & Semantic Code Recommendations**: Search public GitHub repositories by keyword & language (`GET /api/v1/github/search`) with pre-clone size warnings (`> 50 MB`), automatically enrich cloned repos with stars/license/topics/commit SHA (`github_meta`), open commit-pinned line links (`blob/<sha>/<file>#L10-L42`) directly from the Source viewer, check upstream commit freshness (`GET /api/v1/repos/{id}/github-status`), run on-demand public GitHub issue lookups for debugging symbols (strictly disabled for local/private repos), and discover semantically similar code via local vector neighbors (`GET /api/v1/chunks/{id}/similar`) inside the tabbed **`Details`** drawer (`Graph | Imports | Similar | Issues`).
- **Hybrid Open-Source Code Search, Direct Exact/Regex Bypass & Repo Groups**: Sub-150ms local search combining SQLite FTS5 BM25, Tree-sitter AST structure, and LanceDB embeddings via Reciprocal Rank Fusion (`Hybrid`, `Exact`, and `Regex` modes). Explicit **`Exact`** and **`Regex`** modes run strict direct text/pattern matching and bypass the local SLM by default—even when a model is loaded—while providing an on-demand in-place **`Explain matches with AI`** action directly below the hit cards. Supports inline filter operators (`repo:`, `repo:*`, `path:`, `-path:`, `lang:`, `type:`, `"exact"`, `/regex/`), `Active Repo | All Repos` scope toggle, multi-language symbol/call extraction (Python AST + TypeScript/JS, Go, Rust, Java, C/C++, C#, Markdown, YAML, JSON, SQL, Shell), hardened public GitHub shallow cloning (`core.hooksPath=`, `core.symlinks=false`, `protocol.file.allow=never`, `--no-recurse-submodules`), symlink-escape scanning guards, live stage/batch indexing progress (`GET /api/v1/index/progress/{job_id}`), SHA-256 incremental file-hash re-indexing with atomic LanceDB MVCC / SQLite dual-store rollback, safe repository deletion (`DELETE /api/v1/repos/{id}`), and **Repo Groups**.
- **Precision Light & Dark Codebase Research Studio (`frontend/`)**:
  - Built on native TailwindCSS v4 semantic Light/Dark tokens (`Inter` + `JetBrains Mono`, WCAG AA+ contrast across both obsidian dark and daylight slate themes, zero `!important` overrides) paired with **Phosphor Icons** (`@phosphor-icons/react`), 4 custom 16×16 geometric SVGs (`BrandMarkIcon`, `StrataIcon`, `LocalEngineIcon`, `CallGraphIcon`), and Emil Kowalski tactile motion rules (`prefers-reduced-motion` compliant).
  - Progressive-disclosure 2-pane workspace (`Chat` + unified right-side **`Code`** panel): clean startup (no auto-connected demo repo) with a minimal empty chat canvas and one-click `Load <Model>` / `Disconnect` controls; centered reading & ranked `SearchHitCards` feed (`max-w-3xl`) with throttled live WebLLM token streaming, cancellation feedback, bold+backtick clickable inline symbols backed by a session chunk cache, and per-turn `Audit Trace` snapshots; composer `Options` popover (`Match Mode`, `Search Scope`, clickable filter chips, Repo Groups); unified **`Code`** panel toggling **`Files`** (`class` $\to$ `method` symbol tree), **`Source`** (pixel-aligned multi-language PrismJS viewer, full-file mode with full-file clipboard copy, multi-token in-file search, tabbed **`Details`** drawer `Graph | Imports | Similar | Issues`, plus a docked collapsible `Files` sidebar when expanded fullscreen), and **`Code Map`** (Three.js module-clustered 3D dependency monoliths/pillars with Light & Dark WebGL theming, empty/loading/error states, drag-threshold click selection, and Group Member Switcher).
  - Hardened accessibility & safety: modal focus trapping and focus restoration (`useFocusTrap.ts`), global keyboard shortcut modal guards, mobile 2-tab shell (`Chat | Code`) with `codeFocusNonce` re-focus, flat non-nested interactive hit cards, split 1-click SLM topbar control, cancellable indexing with live GPU progress bar and dismiss guard, and two-step confirmations for session resets, repository/group deletion, and model cache clearing.

## Tech Stack

**Frontend (Codebase Research Studio — `frontend/`)**
- **Core Framework**: React 19, TypeScript, Vite 6
- **Design System & Iconography**: TailwindCSS v4 semantic Light/Dark tokens (`Inter` & `JetBrains Mono`), `@phosphor-icons/react` + bespoke 16×16 geometric SVGs
- **Edge Inference Engine**: `@mlc-ai/web-llm` (WebGPU quantized SLM execution in Web Worker via `createWebllmSession`)
- **Agent Orchestration & Trace Audit**: `@nemoir/compiler-wasm`, `@nemoir/web-runtime`, `@nemoir/web-ui`
- **3D & Code Visualization**: Three.js (Light/Dark 3D Code Map) & PrismJS (multi-language syntax highlighting with in-file search)
- **Automated Testing**: Vitest 3, React Testing Library (**518 passed tests** across 44 suites)

**Backend (Retrieval & Ingestion Engine — `backend/`)**
- **Language & Framework**: Python 3.12, FastAPI, Uvicorn
- **AST & Multi-Language Indexing**: Tree-sitter (`tree-sitter-python`, `tree-sitter-typescript`, `tree-sitter-javascript`) + multi-language structural extractor (with symlink & path-escape hardening)
- **Embeddings**: SentenceTransformers (`all-MiniLM-L6-v2`, 384 dimensions)
- **Storage & Search**: LanceDB (columnar vector storage with MVCC rollback) + WAL-mode SQLite FTS5 (BM25 / exact / regex search, SHA-256 incremental file hashes, persistent Strata graph cache) + SQLite workspace conversation store (`data/workspace.db`)
- **Automated Testing**: Pytest 9 + Vitest 3 (940+ automated tests across backend, frontend, and showcase)

**Showcase Landing Page (`showcase/`)**
- **Design System**: React 19 + TailwindCSS v4 (**Neo-Tactile Editorial Brutalism** — `Phudu` / `Inter` / `JetBrains Mono`, parchment `#f4f3eb`, forest moss `#0a1f10`, electric acid lime `#68f12b`), featuring interactive AST vs. naive chunking comparisons and empirical benchmark scorecards.

## Getting Started

### Prerequisites
- Node.js (v18 or higher) & npm
- Python 3.11+ (Python 3.12 recommended) with pip
- A WebGPU-compatible browser (Chrome 113+, Edge 113+) for in-browser SLMs, or local **Ollama** / **LM Studio**

---

### Running the Backend Server
1. Install Python dependencies (using either `requirements.txt` or editable install from `pyproject.toml`):
   ```bash
   pip install -r backend/requirements.txt
   # or: pip install -e backend
   ```
2. Start the FastAPI retrieval server on port 8000:
   ```bash
   python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
   ```
   *(Use `--reload --reload-dir backend/app` if you want auto-reload during backend development without watching `backend/data/cloned_repos/`. On startup, the server automatically initializes LanceDB at `data/lancedb` and pre-warms embedding weights.)*

---

### Running the Frontend Application
1. Navigate into the `frontend/` directory and install dependencies:
   ```bash
   cd frontend
   npm install
   ```
2. Start the Vite development server:
   ```bash
   npm run dev
   ```
3. Open your browser and navigate to `http://localhost:5173`.

---

### Showcase & Interactive Demo Website
A dedicated landing showcase in `showcase/` highlights Tree-sitter AST preservation vs. naive character chunking and the local pipeline:
```bash
cd showcase
npm install
npm run dev
```

---

## Testing & Quality Assurance

Run the automated suites for frontend, showcase, and backend:

- **Frontend Vitest Suite** (`frontend/`):
  ```bash
  npm --prefix frontend test -- --run
  ```
- **Showcase Vitest Suite** (`showcase/`):
  ```bash
  npm --prefix showcase test -- --run
  ```
- **Backend Pytest Suite** (`backend/`):
  ```bash
  pytest backend/app/tests -q
  ```

---

## Usage Workflow

1. **Connect, Discover, Clone & Group Codebases**:
   - Click **`Connect Repo`** in the topbar to open the **Repositories** modal.
   - Open an existing indexed repo (or click **`Disconnect`** / incremental **`Re-index`** / upstream GitHub **`Sync`**), combine 2+ related repos into a **Repo Group**, upload a local folder via **`Browse Folder...`**, or search & shallow-clone a public GitHub repository with a live stage/batch progress bar.
2. **Search Immediately (`Hybrid`, Strict `Exact` / `Regex`) or Load a Local WebGPU SLM**:
   - Click **`Options`** in the composer to switch between `Hybrid`, `Exact` (`Direct · No AI`), and `Regex` (`Direct · No AI`), toggle `Active Repo | All Repos`, insert filter chips (`repo:`, `path:`, `-path:`, `lang:`, `type:`), or manage Repo Groups.
   - `Exact` and `Regex` bypass the SLM by default for instant matches and offer an on-demand in-place **`Explain matches with AI`** button directly below the results.
   - Click **`Qwen 1.5B Load`** in the topbar (or **`Load Qwen 1.5B`** on the empty canvas) for 1-click WebGPU loading, or click **`▾`** to open **Local AI Models** to switch models, inspect GPU/storage fit, and manage cached weights.
3. **Query Code Architecture, Audit Execution & Export Notes**:
   - Run `/overview` for instant index-time Architecture Manifests, ask natural-language code questions in `Hybrid` mode, or press `↑` / `↓` in the composer to recall recent queries for the active repo.
   - Click **`Audit Trace`** on any response to inspect the live-verified NemoIR timeline (`Verified` badge, stage path) and export a `.nemotrace` archive.
   - Pin symbols, traces, or answers to the **`Notes`** tab and export a token-estimated **`AGENT_CONTEXT.md`** pack for your coding agent or a **Human Brief** onboarding doc.
4. **Inspect `Files`, `Source`, Tabbed `Details`, `Notes` & Dual-Mode `Code Map` (`2D Map | 3D Map`)**:
   - Click any matched code line or toggle **`Code`** (`Ctrl+E`) to browse `Files` (expand symbols or click `Open` on any file), inspect syntax-highlighted `Source` (`Snippet` / `Full File` + multi-token `Find`), open **`Details`** (`Graph | Imports | Similar | Issues`), explore the **2D Map** (default) or **3D Map** with interactive 3-column call-chain **Trace**, or compile findings in **`Notes`**.
