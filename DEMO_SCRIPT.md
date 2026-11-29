# CodeSeek AI — Live MVP Demo Script (4–5 Minutes)

> **Environment:** Open **`http://localhost:5173`** in Chrome (113+) or Edge (113+) with WebGPU enabled.
> **One-Command Launcher (when starting fresh):** Run `.\dev.ps1` in PowerShell from the repo root.

---

## Pre-Flight Checklist (Before Presenting)
1. Confirm the top header shows the emerald pill **`API:8000 (LanceDB: ...)`** (green pulsing dot).
2. Confirm **`psf/requests`** is connected in the **Repositories** header button (`284` indexed definitions).
3. *(Optional speed tip for live demos)*: Pre-cache **`Qwen2.5-Coder 0.5B`** (`~390 MB`) or **`1.5B`** (`~980 MB`) once beforehand so clicking **Load** in front of your audience finishes from OPFS cache in seconds instead of waiting on HuggingFace Wi-Fi.

---

## Act 1 — Instant Edge Orientation Without Waiting for GPU (~45 sec)

**Say:**
> *"CodeSeek AI gives developers instant architectural orientation on a Python repository without sending any code to the cloud—and even before loading a local neural model, it stays immediately interactive."*

**Do:**
1. Point out **`WebLLM: Offline`** in the header—explain that local inference is opt-in, so there is zero cold-start block.
2. In the chat box, type and submit:
   ```text
   /overview
   ```
**What to highlight on screen:**
- Instant architectural summary generated from index-time **Architecture Manifests** (`< 5 ms` retrieval) and AST class nodes.
- Real code tabs (`Session`, `PreparedRequest`, `HTTPAdapter`, `Response`) populate automatically in the right-hand pane.

---

## Act 2 — Curated Multi-SLM WebGPU Picker & Hardware Fit (~60 sec)

**Say:**
> *"When the user wants natural-language synthesis, everything runs inside the browser on WebGPU via `@nemoir/web-runtime`'s `createWebllmSession` in a dedicated Web Worker—with pre-flight GPU & storage checks so users don't accidentally OOM."*

**Do:**
1. Click the model selector button in the header (**`Qwen 1.5B`**).
2. Inside the **Edge SLM Model Manager** modal:
   - Point out the **Hardware & Cache Telemetry** bar (`WebGPU` status, browser storage free, cached model count).
   - Point out the **Curated Coding SLMs** (`Qwen2.5-Coder 0.5B` Turbo, `1.5B` Balanced, `3B` Code Pro, `7B` Workstation, `Llama 3.2 3B`, `Phi-3.5 Mini`) and their `@nemoir/web-runtime` **fit badges** (`Recommended`, `Likely OK`, etc.).
   - Toggle **"Show all WebLLM models"** briefly to show the full prebuilt WebLLM catalog, then toggle back.
3. Click **Load Cached** / **Download & Load** on **`Qwen2.5-Coder 0.5B`** (fastest for live demo) or **`1.5B`**, then close the modal once the header turns **`WebLLM: Ready`**.

---

## Act 3 — Intact AST Retrieval, `Calls & Refs` & 3D Strata Map (~90 sec)

**Say:**
> *"Unlike naive chunkers that slice functions mid-line and cause hallucinations, Tree-sitter extracts complete syntax trees and preserves call graphs and class inheritance."*

**Do:**
1. Submit a targeted technical query:
   ```text
   How does HTTPAdapter.send handle connection retries?
   ```
2. As the answer streams in:
   - Point out the right-hand **PrismJS AST Viewer** showing the complete intact method with decorators, docstring, and exact source line numbers.
   - Click an **inline symbol pill** or **Cited** chip under the chat response to jump focus directly to that definition.
3. Expand **`Calls & Refs`** in the viewer toolbar:
   - Show how calls are separated into repo-local definitions (clickable to navigate 1-hop) vs. Python built-ins, alongside `Called By` and `Inherits` / `Subclasses`.
4. Switch the viewer toggle from **Code** to **3D Strata Map**:
   - Point out module-clustered blocks colored by architectural tier (`Foundation` -> `Adapters` -> `Core` -> `Entrypoints`), directional **call + inheritance arcs**, and the **Electric Sky citation highlight** spotlighting the exact nodes referenced by the AI response.

---

## Act 4 — Deterministic NemoIR Workflow & Verifiable `.nemotrace` Audit (~60 sec)

**Say:**
> *"Small local models break easily under open-ended ReAct tool loops. Instead, we compile an explicit `.nemo` workflow into WebAssembly IR so retrieval, policy checks, and retries are deterministic and auditable."*

**Do:**
1. On the completed assistant run inside the chat pane, expand the **NemoIR Workflow Trace** drawer.
2. Point out the explicit coalesced stage timeline:
   - `SearchingAST` $\to$ `EnrichCallees` (1-hop callee lookup) $\to$ `Synthesizing`
   - Declarative **`deny http.fetch` policy check** (only `localhost` / `127.0.0.1` allowed; external domains rejected).
   - Output validation & retry guardrails.
3. Click **`Export .nemotrace`** to download the verifiable `.nemotrace` ZIP audit archive (containing `manifest.json` bound to `irSha256`, `public/events.ndjson`, and `integrity.json`).

---

## Act 5 — Hallucination Guardrail & Custom Repo Indexing (~30 sec)

**Do:**
1. Submit a non-existent symbol query to prove zero-hallucination fallback (`EmptyFallback` stage):
   ```text
   nonexistent_quantum_router_xyz
   ```
   Show the explicit *"No Matching Code Definitions Found"* card instead of fabricated code.
2. Open **Repositories** $\to$ **Add New Repository** $\to$ show **Browse Folder (Explorer)...** (or switch briefly to **`sample_codebase`**) to demonstrate local multi-repo ingestion.

---

## Quick Q&A Talking Points (For Supervisors / Examiners)
- **"Why not just run Claude Code / Antigravity on the repo?"**
  Claude Code excels as a *coding agent* that edits files and runs tests using cloud frontier models. CodeSeek is a **zero-egress visual codebase cartographer**: synchronized AST viewer + `Calls & Refs` + 3D Strata Map, offline WebGPU inference at zero API cost, and verifiable `.nemotrace` privacy guarantees.
- **"Why is automatic multi-hop capped at 1-hop / 2 callees?"**
  Compiled `codeRetrieval.nemo` keeps WebGPU prompt prefill fast (`500–2,100` adaptive tokens) and avoids quadratic ambiguity when Python `calls` aren't type-inferred—while letting humans explore unlimited hops interactively via `Calls & Refs` and 3D Strata.
- **"Why separate FastAPI backend + WebGPU browser?"**
  Browsers cannot natively index arbitrary local filesystems at high speed with Tree-sitter C-bindings and LanceDB columnar storage. Keeping a local Python daemon cleanly isolates ingestion, and bundling into Electron/Tauri is the natural next productionization step.
