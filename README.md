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
- **GitHub REST API Discovery, Deep-Links & Semantic Code Recommendations**: Search public GitHub repositories by keyword & language (`GET /api/v1/github/search`) with pre-clone size warnings (`> 50 MB`), automatically enrich cloned repos with stars/license/topics/commit SHA (`github_meta`), open commit-pinned line links (`blob/<sha>/<file>#L10-L42`) directly from the Source viewer, check upstream commit freshness (`GET /api/v1/repos/{id}/github-status`), run on-demand public GitHub issue lookups for debugging symbols (strictly disabled for local/private repos), and discover semantically similar code via local vector neighbors (`GET /api/v1/chunks/{id}/similar`) inside `Calls & References`.
- **Hybrid Open-Source Code Search & Repo Groups**: Sub-150ms local search combining SQLite FTS5 BM25, Tree-sitter AST structure, and LanceDB embeddings via Reciprocal Rank Fusion (`Hybrid`, `Exact`, and `Regex` modes), inline filter operators (`repo:`, `repo:*`, `path:`, `-path:`, `lang:`, `type:`, `"exact"`, `/regex/` combining cleanly with operators, plus structured regex error feedback), `Active Repo | All Repos` scope toggle, multi-language symbol/call extraction (Python AST + TypeScript/JS, Go, Rust, Java, C/C++, C#, Markdown, YAML, JSON, SQL, Shell), direct public GitHub shallow cloning (`git clone --depth 1`), safe repository deletion (`DELETE /api/v1/repos/{id}` strictly deleting only managed upload/clone copies), and **Repo Groups** for focused cross-repository search.
- **Precision Light & Dark Codebase Research Studio (`frontend/`)**:
  - Built on native TailwindCSS v4 semantic Light/Dark tokens (`Inter` + `JetBrains Mono`, WCAG AA+ contrast across both obsidian dark and daylight slate themes, zero `!important` overrides) paired with **Phosphor Icons** (`@phosphor-icons/react`) and 4 custom 16×16 geometric SVGs (`BrandMarkIcon`, `StrataIcon`, `LocalEngineIcon`, `CallGraphIcon`).
  - Progressive-disclosure 2-pane workspace (`Chat` + unified right-side **`Code`** panel): clean startup (no auto-connected demo repo) with a minimal empty chat canvas and one-click `Load <Model>` / `Disconnect` controls; centered reading & ranked `SearchHitCards` feed (`max-w-3xl`) with throttled live WebLLM token streaming, cancellation feedback, bold+backtick clickable inline symbols backed by a session chunk cache, and per-turn `Audit Trace` snapshots; composer `Options` popover (`Match Mode`, `Search Scope`, clickable filter chips, Repo Groups); unified **`Code`** panel toggling **`Files`** (`class` $\to$ `method` symbol tree), **`Source`** (pixel-aligned multi-language PrismJS viewer, full-file mode with full-file clipboard copy, multi-token in-file search, `Calls` graph drawer, plus a docked collapsible `Files` sidebar when expanded fullscreen), and **`Code Map`** (Three.js module-clustered 3D dependency monoliths/pillars with Light & Dark WebGL theming, drag-threshold click selection, and Group Member Switcher).
  - Hardened accessibility & safety: modal focus trapping and focus restoration (`useFocusTrap.ts`), global keyboard shortcut modal guards, mobile 2-tab shell (`Chat | Code`), flat non-nested interactive hit cards, mobile-accessible SLM model picker, cancellable indexing with elapsed timer, and two-step confirmations for session resets, repository/group deletion, and model cache clearing.

## Tech Stack

**Frontend (Codebase Research Studio — `frontend/`)**
- **Core Framework**: React 19, TypeScript, Vite 6
- **Design System & Iconography**: TailwindCSS v4 semantic Light/Dark tokens (`Inter` & `JetBrains Mono`), `@phosphor-icons/react` + bespoke 16×16 geometric SVGs
- **Edge Inference Engine**: `@mlc-ai/web-llm` (WebGPU quantized SLM execution in Web Worker via `createWebllmSession`)
- **Agent Orchestration & Trace Audit**: `@nemoir/compiler-wasm`, `@nemoir/web-runtime`, `@nemoir/web-ui`
- **3D & Code Visualization**: Three.js (Light/Dark 3D Code Map) & PrismJS (multi-language syntax highlighting with in-file search)
- **Automated Testing**: Vitest 3, React Testing Library (**515 passed tests** across 44 suites)

**Backend (Retrieval & Ingestion Engine — `backend/`)**
- **Language & Framework**: Python 3.12, FastAPI, Uvicorn
- **AST & Multi-Language Indexing**: Tree-sitter (`tree-sitter-python`) + structured multi-language line-block scanner
- **Embeddings**: SentenceTransformers (`all-MiniLM-L6-v2`, 384 dimensions)
- **Storage & Search**: LanceDB (columnar vector storage) + SQLite FTS5 (BM25 / exact / regex search index)
- **Automated Testing**: Pytest 9 (**352 passed tests**)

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
   python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
   ```
   *(On startup, the server automatically initializes LanceDB at `data/lancedb` and pre-warms embedding weights.)*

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

- **Frontend Vitest Suite** (`frontend/`, **511 passed**):
  ```bash
  npm --prefix frontend test -- --run
  ```
- **Showcase Vitest Suite** (`showcase/`, **6 passed**):
  ```bash
  npm --prefix showcase test -- --run
  ```
- **Backend Pytest Suite** (`backend/`, **352 passed**):
  ```bash
  pytest backend/app/tests -q
  ```

---

## Usage Workflow

1. **Connect, Clone & Group Codebases**:
   - Click **`Connect Repo`** in the topbar to open the **Repositories** modal.
   - Open an existing indexed repo, combine 2+ related repos into a **Repo Group**, upload a local folder via **`Browse Folder...`**, or shallow-clone a public GitHub repository (`owner/repo`).
2. **Search Immediately or Load a Local WebGPU SLM (Optional)**:
   - Codebase search works immediately without loading a GPU model. Click **`Options`** in the composer to switch between `Hybrid`, `Exact`, and `Regex` matchers, click filter chips (`repo:`, `path:`, `-path:`, `lang:`, `type:`), or manage Repo Groups.
   - Click **`Qwen 1.5B · Load`** in the topbar (or **`Load Qwen 1.5B`** on the empty canvas) to load the active local WebGPU model in a single click, or click the adjacent caret (`▾`) to open **Local AI Models** to switch models, inspect GPU/storage fit, and manage cached weights.
3. **Query Code Architecture & Audit Execution**:
   - Run `/overview` for instant index-time Architecture Manifests, ask natural-language code questions, or switch to **`General`** mode (`/chat`) for multi-turn local chat.
   - Click **`Audit Trace`** on any response to inspect the compiled NemoIR timeline and export a verifiable `.nemotrace` archive.
4. **Inspect Source, Calls & Code Map**:
   - Click any matched code line or toggle **`Inspector`** (`Ctrl+E`) to view syntax-highlighted source (`Snippet` / `Full File`), trace `Calls & References`, or switch to **Code Map** (fully themed in both Light and Dark modes).
