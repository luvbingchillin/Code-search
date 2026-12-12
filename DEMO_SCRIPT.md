# CodeSeek AI — Live Demo Script (4–5 Minutes)

> **Environment:** Open **`http://localhost:5173`** in Chrome (113+) or Edge (113+) with WebGPU enabled.
> **One-Command Launcher (when starting fresh):** Run `.\dev.ps1` in PowerShell from the repo root.

---

## Pre-Flight Checklist (Before Presenting)
1. Confirm the top bar shows the green **`API · <count>`** pill (healthy local FastAPI backend).
2. Confirm **`psf/requests`** is connected in the **`Connect Repo`** topbar button.
3. *(Optional speed tip for live demos)*: Pre-cache **`Qwen2.5-Coder 0.5B`** (`~390 MB`) or **`1.5B`** (`~980 MB`) once beforehand so clicking **Load Cached** finishes in seconds without waiting on HuggingFace Wi-Fi.

---

## Act 1 — Instant Edge Orientation Without Waiting for GPU (~45 sec)

**Say:**
> *"CodeSeek AI gives developers instant architectural orientation and code search across multi-language repositories without sending any code to the cloud—and even before loading a local neural model, search stays immediately interactive."*

**Do:**
1. Point out **`Qwen 1.5B · Idle`** in the top bar—local GPU inference is opt-in, so there is zero cold-start block.
2. Click **`Run /overview ->`** on the repository briefing (or submit `/overview`).
**What to highlight on screen:**
- Instant architectural summary resolved from index-time **Architecture Manifests** (`< 5 ms` retrieval) and AST class nodes.
- Click **`Options`** in the composer to show **`Hybrid | Exact | Regex`**, **`Active Repo | All Repos`**, clickable filter operators (`lang:`, `path:`, `-path:`, `repo:*`, `/regex/`), and **Repo Groups**.

---

## Act 2 — Curated Multi-SLM WebGPU Picker & Hardware Fit (~60 sec)

**Say:**
> *"When you want natural-language synthesis, everything runs inside the browser on WebGPU via `@nemoir/web-runtime`'s `createWebllmSession` in a dedicated Web Worker—with pre-flight GPU and storage checks."*

**Do:**
1. Click the model button in the top bar (**`Qwen 1.5B · Idle`**).
2. Inside **Local AI Models**:
   - Point out the **Hardware & Storage Telemetry** strip (WebGPU adapter, browser storage free, cached count).
   - Point out the **Recommended Models** (`Qwen2.5-Coder 0.5B / 1.5B / 3B / 7B`, `Llama 3.2 3B`, `Phi-3.5 Mini`) and their fit badges.
   - Toggle **"Show all WebLLM models"** briefly, then toggle back.
3. Click **Load Cached** / **Download & Load** on **`Qwen2.5-Coder 0.5B`** or **`1.5B`**, then close the modal once the top bar turns **`Ready`**.

---

## Act 3 — Live Streaming, Intact AST Inspection & Code Map (~90 sec)

**Say:**
> *"Unlike naive chunkers that slice functions mid-line, Tree-sitter extracts complete syntax trees and preserves call graphs and class inheritance—and TypeScript, Go, and Rust files also extract top-level classes, functions, imports, and call edges."*

**Do:**
1. Submit a targeted technical query:
   ```text
   How does HTTPAdapter.send handle connection retries?
   ```
2. As tokens stream live into the response card:
   - Point out the topbar **`Generating…`** indicator and the **`Stop`** button.
   - Click a **clickable inline symbol** or matched code line in **`SearchHitCards`** to open the **Evidence Inspector** (`Source` view) scrolled directly to the matching line.
3. Expand **`Calls`** in the Inspector toolbar:
   - Show callers, repo-local outgoing calls (clickable to navigate 1-hop with **`Back`** trail), inheritance, and imports.
   - Toggle **`Full File`** and **`Find`** (supports multi-token queries like `def send`).
4. Switch the Inspector toggle from **`Source`** to **`Code Map`**:
   - Left-drag to orbit smoothly without accidental node selection, then click a block to inspect callers/callees and jump back to Source view.

---

## Act 4 — Deterministic NemoIR Workflow & Verifiable `.nemotrace` Audit (~60 sec)

**Say:**
> *"Small local models break easily under open-ended ReAct tool loops. Instead, we compile an explicit `.nemo` workflow into WebAssembly IR so retrieval, policy checks, and retries are deterministic and auditable."*

**Do:**
1. Click **`Audit Trace`** under the completed assistant turn to open that turn's **NemoIR Verifiable Execution Trace** modal.
2. Point out the explicit stage timeline (`SearchingAST -> EnrichCallees -> Synthesizing`), SHA-256 IR provenance (`irSha256`), and localhost-only `deny http.fetch` policy.
3. Click **`Export .nemotrace`** to download the verifiable `.nemotrace` ZIP audit archive.

---

## Act 5 — Hallucination Guardrail & Safe Repository Lifecycle (~30 sec)

**Do:**
1. Submit a non-existent symbol query (`nonexistent_quantum_router_xyz`) to prove the zero-hallucination `EmptyFallback` guardrail skips the SLM.
2. Open **`Connect Repo`** to show **Existing Repositories** (Re-index + safe 2-step Delete), **Repo Groups**, and **Add New Repository** (Local Path / Folder Upload / Public GitHub Clone with live timer & Cancel).
