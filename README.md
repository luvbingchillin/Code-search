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
- **Precision Dark Slate Developer Workspace & 3D Strata Map**: Split-pane developer IDE (`Inter` + `JetBrains Mono`) featuring interactive chat, hierarchical file/class/method Explorer (`class` $\to$ `method` nesting), interactive `Calls & Refs` relationship inspector (`Inherits`, `Subclasses`, `Methods`, `Called By`, `Calls`), PrismJS Python AST viewer, local folder upload indexing, and an interactive Three.js **3D Strata Map** (module-clustered CodeCity monoliths/pillars with directional call and inheritance arcs).

## Tech Stack

**Frontend (Developer IDE App — `frontend/`)**
- **Core Framework**: React 19, TypeScript, Vite 6
- **Design System**: TailwindCSS v4 (**Precision Dark Slate IDE** — `Inter` & `JetBrains Mono`, `#070a12` obsidian canvas, Electric Sky `#38bdf8` primary/citation accent)
- **Edge Inference Engine**: `@mlc-ai/web-llm` (WebGPU quantized SLM execution in Web Worker via `createWebllmSession`)
- **Agent Orchestration & Trace Audit**: `@nemoir/compiler-wasm`, `@nemoir/web-runtime`, `@nemoir/web-ui`
- **3D & Code Visualization**: Three.js (3D Strata Map) & PrismJS (Python syntax highlighting with search)
- **Automated Testing**: Vitest 3, React Testing Library (**570 passed tests**)

**Backend (Retrieval & Ingestion Engine — `backend/`)**
- **Language & Framework**: Python 3.12, FastAPI, Uvicorn
- **AST Parser**: Tree-sitter (`tree-sitter-python`)
- **Embeddings**: SentenceTransformers (`all-MiniLM-L6-v2`, 384 dimensions)
- **Vector Storage**: LanceDB (primary columnar vector storage) & SQLite Vector Store (testing fallback)
- **Automated Testing**: Pytest 9 (**335 passed tests**)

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

- **Frontend Vitest Suite** (`frontend/`, **570 passed**):
  ```bash
  npm --prefix frontend test -- --run
  ```
- **Showcase Vitest Suite** (`showcase/`, **7 passed**):
  ```bash
  npm --prefix showcase test -- --run
  ```
- **Backend Pytest Suite** (`backend/`, **335 passed**):
  ```bash
  pytest backend/app/tests -q
  ```

---

## Usage Workflow

1. **Connect & Index Codebases**:
   - Click the **Repositories** button in the header.
   - Choose a pre-indexed codebase (`psf/requests`, `sample_codebase`), browse a local folder from your file explorer to upload `.py` sources, or enter a local filesystem directory to ingest.
2. **Select & Load an Edge SLM (Optional)**:
   - Queries work immediately out of the box using live backend AST retrieval and deterministic summaries.
   - Click the model picker in the header (e.g., `Qwen 1.5B`) to open the **Edge SLM Model Manager**, compare curated coding SLMs or the full WebLLM catalog, inspect hardware fit and browser cache status, or clear cached shards.
   - Click **WebLLM: Offline → Click to Load** to initialize your chosen model on WebGPU.
3. **Query Code Architecture**:
   - Ask overview questions (e.g., *"what does this codebase do"*, `"/overview"`) or targeted logic questions (e.g., *"How does Session.send handle retries?"*).
   - Expand the **NemoIR Workflow Trace** drawer on any active or completed run and export the verifiable `.nemotrace` ZIP audit archive.
4. **Inspect AST & 3D Strata Map**:
   - The right-hand pane renders syntax-highlighted Python definitions, hierarchical file/class/method trees, clickable `Calls & Refs` relationships, and the interactive Three.js **3D Strata Map**.
