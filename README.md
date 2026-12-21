# Generative Code Retrieval: Search Engine for Open Source Software

An autonomous, privacy-first developer onboarding tool that retrieves, visualizes, and explains Python codebase architectures using local Edge AI.

This project evolved from the CodeOrient baseline to solve its three critical flaws: semantic fragmentation, cloud latency, and lack of data privacy.

## Features

- **100% Edge-Computed Privacy**: Zero cloud API dependencies. All local WebGPU LLM inference runs inside the browser via a dedicated Web Worker (`webllm.worker.ts`), while AST indexing, embeddings, and LanceDB search run on your local FastAPI service (`localhost:8000`) guarded by a declarative NemoIR `deny http.fetch` policy that permits only local/relative endpoints.
- **Curated Multi-SLM WebGPU Runtime (`@nemoir/web-runtime`)**:
  - Powered by `@nemoir/web-runtime`'s `createWebllmSession()` lifecycle manager with off-main-thread Web Worker inference.
  - **Curated Coding Shortlist**: `Qwen2.5-Coder` (`0.5B` Turbo, `1.5B` Balanced default, `3B` Code Pro, `7B` Workstation), `Llama-3.2-3B-Instruct`, and `Phi-3.5-mini-instruct (1K)`—plus an optional **Show all WebLLM models** toggle to inspect the full prebuilt WebLLM LLM catalog.
  - **Hardware Fit & Cache Control**: Pre-flight WebGPU probing (`shader-f16`, adapter info, `navigator.storage.estimate()`), hardware fit badges, OPFS/IndexedDB cached-model grouping, per-model & Clear-All cache deletion, corrupt-shard recovery (`retryLoad`), async WGSL warmup, and adaptive AST prompt/output token budgets (with `<think>` sanitization for reasoning models).
- **Structural AST-Driven Ingestion**: Tree-sitter Python parser extracting complete function, async function, method, and class nodes with decorators, docstrings, base-class inheritance (`bases`), and call-graph metadata to eliminate semantic fragmentation.
- **Index-Time Architecture Manifests**: Pre-computed architectural summaries stored per repository for instant (`< 5ms`) `/overview` retrieval.
- **End-to-End Deterministic NemoIR Orchestration**:
  - `@nemoir/compiler-wasm` JIT-compiles `codeRetrieval.nemo` (`target: 'web'`) with SHA-256 IR provenance (`irSha256`).
  - `@nemoir/web-runtime` `WorkflowAgent` executes the 4-stage retrieval workflow (`SearchingAST` $\to$ `EnrichCallees` $\to$ `Synthesizing` / `EmptyFallback`) with `modelOutputValidators` semantic retries and structured event streaming.
  - `@nemoir/web-ui` `WorkflowTraceDrawer` coalesces live stage/tool telemetry in the chat runner and supports verifiable `.nemotrace` ZIP audit archive export (`TraceRecorder`).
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
- **AST & Multi-Language Indexing**: Tree-sitter (`tree-sitter-python`) + regex-based multi-language structural extractor (with symlink & path-escape hardening)
- **Embeddings**: SentenceTransformers (`all-MiniLM-L6-v2`, 384 dimensions)
- **Storage & Search**: LanceDB (columnar vector storage with MVCC rollback) + SQLite FTS5 (BM25 / exact / regex search + SHA-256 incremental file hashes)
- **Automated Testing**: Pytest 9 (**358 passed tests**)

**Showcase Landing Page (`showcase/`)**
- **Design System**: React 19 + TailwindCSS v4 (**Neo-Tactile Editorial Brutalism** — `Phudu` / `Inter` / `JetBrains Mono`, parchment `#f4f3eb`, forest moss `#0a1f10`, electric acid lime `#68f12b`), featuring interactive AST vs. naive chunking comparisons and empirical benchmark scorecards.

## Getting Started

### Prerequisites
- Node.js (v18 or higher) & npm
- Python 3.10+ (Python 3.12 recommended) with pip
- A WebGPU-compatible browser (Google Chrome 113+, Microsoft Edge 113+)

---

### Running the Backend Server
1. Navigate to the backend directory and install dependencies:
   ```bash
   pip install -r backend/requirements.txt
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

- **Frontend Vitest Suite** (`frontend/`, **526 passed**):
  ```bash
  npm --prefix frontend test -- --run
  ```
- **Showcase Vitest Suite** (`showcase/`, **6 passed**):
  ```bash
  npm --prefix showcase test -- --run
  ```
- **Backend Pytest Suite** (`backend/`, **361 passed**):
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
3. **Query Code Architecture & Audit Execution**:
   - Run `/overview` for instant index-time Architecture Manifests, ask natural-language code questions in `Hybrid` mode, or switch to **`General`** (`/chat`) for multi-turn local chat.
   - Click **`Audit Trace`** on any response to inspect the compiled NemoIR timeline (`IR sha256`, `policy_checked`, stage transitions) and export a verifiable `.nemotrace` archive.
4. **Inspect `Files`, `Source`, Tabbed `Details` & Dual-Mode `Code Map` (`2D Map | 3D Map`)**:
   - Click any matched code line or toggle **`Code`** (`Ctrl+E`) to browse `Files`, inspect syntax-highlighted `Source` (`Snippet` / `Full File` + multi-token `Find`), open **`Details`** (`Graph | Imports | Similar | Issues`), or explore the Light/Dark **Code Map** (`2D Map` layered architecture flow + `3D Map` with `Files | Classes & Funcs` and `3D | Iso` views).
