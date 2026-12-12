# CodeSeek AI — User Flow Scenarios & Verification Matrix

This document defines the end-to-end user journeys supported by **CodeSeek AI** (local open-source code search engine + browser WebGPU AI studio) and records verification status across automated suites and live backend checks.

---

## Verification Summary

| Flow | Scenario | Automated Coverage | Live Backend Probe | Status |
| :--- | :--- | :--- | :--- | :--- |
| **F1** | First-Time Onboarding, Health Recovery & Repo Selection | `Header.test.tsx`, `RepoManagerHub.test.tsx`, `AccessibilityAndInteractions.test.tsx` | `/api/v1/health` (`healthy`, `348` chunks), `/api/v1/repos` | Pass |
| **F2** | Instant Code Search (`Hybrid`, `Exact`, `Regex` + Filter Operators) | `OssSearchEngineUI.test.tsx`, `test_oss_search_engine.py` | Hybrid (`130.5 ms`), Exact (`4.9 ms`), Regex (`6.9 ms`), `-path:adapters lang:py` | Pass |
| **F3** | Evidence Inspection, Jump-to-Line, Full File & Call Navigation | `CodeViewerPane.test.tsx`, `Phase4Ergonomics.test.tsx`, `CodeSearchChallenger.test.tsx`, `OssSearchEngineUI.test.tsx` | `/api/v1/repos/requests/file` (`184` lines), `matchLines` line spans | Pass |
| **F4** | Architectural Overview (`/overview`), File Tree & Code Map | `StrataIntegration.test.tsx`, `StrataUIIntegration.test.tsx`, `RepoFileTree.test.tsx`, `PaneMinimization.test.tsx` | `/manifest` (`576` chars), `/tree` (`15` files / `284` defs), `/strata-graph` (`284` nodes / `443` edges) | Pass |
| **F5** | Multi-Language Local Indexing & Public GitHub Cloning | `OssSearchEngineUI.test.tsx`, `test_oss_search_engine.py`, `SequentialImprovementsE2E.test.tsx` | `POST /api/v1/index/github` SSRF/scheme guard (`400` on `file:///etc/passwd`) | Pass |
| **F6** | Multi-Repository Groups (Focused Cross-Repo Search) | `OssSearchEngineUI.test.tsx`, `test_oss_search_engine.py` | Comma-separated `repo_id="requests,sample_codebase"` on `/search` & `/entity` | Pass |
| **F7** | Local WebGPU AI Synthesis (`Codebase`), General Chat (`/chat`) & Trace Audit | `WebLLMIntegration.test.tsx`, `ModelManagerModal.test.tsx`, `CommandRouter.test.tsx`, `AgentRunner.test.tsx`, `NemoRuntimeIntegration.test.tsx` | Verified via compiled `@nemoir/compiler-wasm` + WebLLM worker mocks | Pass |
| **F8** | Gating, Cancellation (`Stop`), Accessibility & Safe Destructive Actions | `SlashCommandsAndIntent.test.tsx`, `AdversarialStress.test.tsx`, `UXFlowsRefinement.test.tsx`, `PrecisionInstrumentRemediation.test.tsx`, `StabilizationFixes.test.tsx` | Verified across 507 frontend Vitest + 348 backend Pytest tests | Pass |

---

## Detailed User Flow Scenarios

### Flow 1 — First-Time Onboarding, Health Recovery & Opening a Repository
**Goal:** Open the app, verify backend connectivity, and connect to an indexed repository.

1. User opens the Studio (`http://localhost:5173`).
   - Workspace opens cleanly in focused Reading & Q&A mode (the unified **`Code`** panel starts closed, with no demo repo auto-connected).
   - If the local FastAPI backend (`localhost:8000`) is stopped, an actionable `Local Backend Required` banner displays the startup command with a `Copy` button and `Retry Connection`.
   - Once healthy, the topbar shows `API · <chunks>` with a green indicator dot.
2. User clicks **`Connect Repo`** (or **`Connect or Index Repository`** on the empty screen) to open the **Repositories** modal.
3. User filters the existing list and clicks **`Open & Query`** on an indexed repository (e.g., `psf/requests`).
4. **Expected Result:**
   - Modal closes; topbar displays the active repository name (`psf/requests`).
   - Clean empty chat canvas displays the compact active repository pill (with one-click **Disconnect** `×` and optional GitHub link/stars), 1-click **`Load <Model>`**, **`Explore Code Map`**, and **`Run /overview`**.

---

### Flow 2 — Instant Code Search Without Loading an AI Model
**Goal:** Search a repository immediately with zero GPU download using `Hybrid`, `Exact`, or `Regex` modes and inline search filters.

1. Keep the local AI model unloaded (`Qwen 1.5B · Load` in the topbar, or click it once anytime for 1-click WebGPU loading).
2. Click **`Options`** in the **Codebase** composer bar to pick a matcher mode (`Hybrid`, `Exact`, `Regex`), switch **Search Scope** (`Active Repo` / `Active Group` vs `All Repos`), or insert clickable filter chips:
   - **Hybrid:** Combines keyword (FTS5 BM25), code structure, and semantic embeddings via RRF (e.g., `Session.send`).
   - **Exact:** Literal substring match with line-number previews (e.g., `HTTPAdapter` or `"Connection aborted by peer"`).
   - **Regex:** Regular expression match (e.g., `/def\s+prepare_\w+/` or combined `lang:py /def\s+send/`). Invalid regex patterns return an inline warning banner instead of silent empty results.
3. Optionally click filter chips (`repo:`, `repo:*`, `path:`, `-path:`, `lang:`, `type:`, `"exact"`, `/regex/`) to insert operators directly into your query; applied operators display as chips on the response card.
4. Submit with `Enter` or **`Search`**.
5. **Expected Result:**
   - Ranked **`SearchHitCards`** appear immediately showing result/file telemetry, file paths + line ranges, symbol identifiers, and up to 3 matched code lines with highlighted `<mark>` spans.
   - If >6 matches return, extra matches stay collapsed behind **`Show all N matches (+K more)`**.
   - Redundant plain-text summary stays tucked inside a collapsible **`Text summary`** disclosure.
   - Only the latest search shows the optional one-click **`Load <Model>`** upgrade strip.

---

### Flow 3 — Evidence Inspection, Jump-to-Line, Full File & Call Navigation
**Goal:** Jump from a search match directly to source code, inspect full file context, search inside the file, and trace callers/callees.

1. Click any matched code line inside a **`SearchHitCard`**.
2. **Expected Result:**
   - Right-side **Evidence Inspector** opens automatically in **Source** view.
   - Code is syntax-highlighted using the chunk's language grammar (Python, TypeScript/TSX, JavaScript/JSX, Go, Rust, JSON, Markdown, YAML, Bash, SQL).
   - The clicked line number is highlighted in amber in the gutter and scrolled into view.
3. Click **`Full File`** to expand the complete source file from disk (highlighting the active symbol range in sky blue and copying the full file when clicking Copy); click **`Snippet`** to return to the definition slice.
4. Click the in-code **Find** icon, type a single or multi-token phrase (e.g. `def send`, `->`), and step across matches with `Enter` / `Shift+Enter` or the Up/Down chevrons.
5. Click **`Calls`** to open the AST relationship drawer (Callers, Outgoing Calls, Inheritance, Imports), click a callee to navigate directly to its definition, and click **`Back`** to unwind navigation history.

---

### Flow 4 — Architectural Overview, Unified `Code` Panel (`Files | Source | Code Map`) & Fullscreen IDE Mode
**Goal:** Understand repository structure visually and navigate via keyboard shortcuts.

1. Click **`Run /overview ->`** (or type `/overview`).
   - Pre-computed Architecture Manifest resolves instantly without running a slow multi-file scan.
2. Press `Ctrl+\` (or click **`Files`** in the topbar) to open the collapsible File & Symbol tree, filter symbols, and click a function/class to open it in Source view.
3. Click **`Explore Code Map`** (or open **`Inspector`** via `Ctrl+E` and switch to **`Code Map`**) to render the 4-tier 3D dependency model (`Foundation` → `Adapters` → `Core Logic` → `Entrypoints`), themed natively in both Light and Dark modes (with a Group Member Switcher when a Repo Group is active).
4. Left-drag to orbit smoothly (`> 6px` drag threshold prevents accidental selection) and click any 3D block to open the node inspector popup showing callers/callees, then click **`Open in Source View`** to jump directly to its implementation.
5. Press `Ctrl+E` to toggle the Inspector, `Ctrl+K` or `/` to focus the search box, and `Esc` to exit expanded inspector or dismiss modals (with automatic focus restoration).

---

### Flow 5 — Multi-Language Local Indexing & Public GitHub Cloning
**Goal:** Index a new multi-language local folder or clone a public GitHub repository directly from the UI.

1. Open **Repositories** → **`Add New Repository`**.
2. **Local Path / Folder:**
   - Enter a local path or click **`Browse Folder...`** to upload supported files (`.py`, `.pyi`, `.ts`, `.tsx`, `.js`, `.jsx`, `.go`, `.rs`, `.java`, `.md`, `.yml`/`.yaml`, `.toml`, `.json`, `.sql`, `.sh`, `Dockerfile`, `Makefile`).
   - Click **`Index Repo`**; Python files undergo Tree-sitter AST extraction while other languages are indexed as searchable line blocks into both LanceDB and SQLite FTS5.
3. **Clone GitHub URL:**
   - Switch to **`Clone GitHub URL`**, enter a public URL or `owner/repo` slug (e.g., `psf/requests` or `encode/httpx`) plus optional branch/tag, and click **`Clone & Index`**.
   - Backend validates the GitHub host (blocking non-GitHub URLs / `file://` schemes with HTTP `400`), performs a shallow `git clone --depth 1`, indexes the codebase, refreshes the list, and selects the newly indexed repo.

---

### Flow 6 — Multi-Repository Groups (Focused Cross-Repo Search)
**Goal:** Group 2+ related repositories (e.g., `frontend` + `backend`, or `requests` + `httpx`) to search across them without noise from unrelated indexed repos.

1. Click **`Options`** → **`Repo Groups`** in the composer (or **Repositories** → **`Repo Groups`** tab).
2. Enter a group name (e.g., `Full-Stack App`), check 2 or more repositories, and click **`Create & Open Group`**.
3. **Expected Result:**
   - Topbar updates to display the Group name + `<N> repos` badge.
   - Empty-session briefing and composer chip reflect the active Group and its member repos.
   - Queries send comma-separated `repo_id` (`repo1,repo2`) to `/api/v1/search` and `/api/v1/entity/{id}`, returning hits strictly from group members while excluding unrelated indexed repos.
   - Each hit card displays its source repository badge (`repoFullName`).
   - Clicking **`Full File`** on a hit from any member repo resolves that hit's own `repoFullName` rather than forcing a single default repo.
   - Opening **`Files`** displays a **Group member switcher** bar to browse any member repo's file tree or Code Map without leaving the Group.
4. Opening a single repository from **Existing Repositories** exits the Group cleanly; deleting the active Group clears group scope cleanly.

---

### Flow 7 — Local WebGPU AI Synthesis, General Chat & Audit Trace
**Goal:** Load a local browser GPU model for grounded explanations, general chat, and verifiable workflow traces.

1. Click the unified model button in the topbar (`Qwen 1.5B · Idle`, accessible on both mobile and desktop) to open **Local AI Models**, inspect hardware fit and cache status, select a model, and click **`Download & Load`**.
2. While the model loads, submit a Codebase search — search stays non-blocking and returns instant code hits immediately.
3. Once **`Ready`**, submit a Codebase question (e.g., *"How does SessionRedirectMixin handle 3xx redirects?"*).
   - While synthesizing, tokens stream live into the progress card (throttled at `~60ms` with `<think>` sanitization) and the topbar shows **`Generating…`**.
   - Completed reply displays the grounded Markdown answer, clickable inline symbol citations (including bold+backticked symbols and historical session cache), supporting **`SearchHitCards`** below the answer, latency telemetry, and a per-turn **`Audit Trace`** button opening that turn's compiled workflow timeline + `.nemotrace` export.
   - If 0 matching code definitions exist, the AI model is skipped (`Codebase AST · No Match`) to prevent hallucinations.
4. Switch the composer pill to **`General`** (or prefix `/chat <prompt>`) for multi-turn direct local AI conversation without repository lookup.

---

### Flow 8 — Gating, Cancellation, Error Handling & Safe Session Reset
**Goal:** Handle edge cases gracefully without locking the UI or losing work to accidental clicks.

1. **No Repository Connected:** Submitting a Codebase query with no repo or group selected returns a clear gating message guiding the user to connect a repo.
2. **Invalid Slash Command:** Submitting an unknown `/foo` command returns an immediate deterministic error listing valid commands without hitting search or the AI model (whereas regex literals like `/def\s+\w+/` pass through to Regex search cleanly).
3. **In-Flight Cancellation:** Clicking **`Stop`** during retrieval or synthesis aborts the request/generation, preserves any partial streamed text with a `*Stopped by user.*` notice, and returns the composer cleanly to `Idle`.
4. **Safe Destructive Confirmation:** Clicking **`New Session`** in the topbar, **`Delete`** on an existing repository (`DELETE /api/v1/repos/{id}`, which never deletes user-owned external local directories), **`Delete`** on a Repo Group, or **`Delete`** on a cached SLM prompts an inline two-step confirmation before clearing state.

---

## Interface Cleanup & Precision Instrument Remediation

To eliminate redundant UI elements, generic iconography, and Light Mode contrast regressions discovered during design critique & technical audit:
1. **Iconography (`@phosphor-icons/react` + `StudioIcons.tsx`):** Removed `lucide-react` across all 13 UI components; adopted Phosphor Icons (`regular` resting + `duotone` active) plus 4 custom 16×16 geometric SVGs (`BrandMarkIcon`, `StrataIcon`, `LocalEngineIcon`, `CallGraphIcon`).
2. **True Semantic Light/Dark Tokens (`index.css` + `StrataCanvas.tsx`):** Deleted the 200-line `!important` Light Mode patch in favor of native Tailwind v4 `@theme inline` tokens with WCAG AA+ contrast (`>= 4.95:1`) across studio chrome, modals, hover states, and Light/Dark Three.js 3D Strata WebGL pads/edges/legends.
3. **Single-Source Chrome (`StudioTopbar.tsx` + `EvidenceInspector.tsx`):** Deduplicated `Source | Code Map` into the Inspector header alone, upgraded the topbar SLM trigger to a split 1-click Load + Model Manager caret pill, and kept the empty chat canvas clean with one-click repo Disconnect.
4. **Progressive Disclosure & Accessibility (`ResearchComposer.tsx`, `SearchHitCards.tsx`, `useFocusTrap.ts`):** Moved search matchers, clickable filter chips, and Repo Groups into the composer `Options` popover; flattened `SearchHitCards` into sibling `<button>` controls (zero nested buttons); added keyboard focus trapping & return-focus across all modals; removed JS `emil-spotlight` `getBoundingClientRect()` hover thrashing.


---

## Real Open-Source Repository Test Suite (3 Repos of Varying Size & Complexity)

All three repositories were cloned live via `POST /api/v1/index/github` (`git clone --depth 1`), persisted into LanceDB + SQLite FTS5, and queried end-to-end (remaining available in **Repositories** for interactive testing):

| Tier | Repository | Primary Language | Files | Indexed Chunks | Clone + Index Time | 3D Strata Graph |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **Small** | [`pallets/itsdangerous`](https://github.com/pallets/itsdangerous) (`pallets__itsdangerous`) | Python | 18 | 179 | 7.70 s | 179 nodes / 291 edges |
| **Medium** | [`encode/httpx`](https://github.com/encode/httpx) (`encode__httpx`) | Python (Async + Sync) | 89 | 1,691 | 40.32 s | 1,691 nodes / 1,030 edges |
| **Large / Polyglot** | [`gin-gonic/gin`](https://github.com/gin-gonic/gin) (`gin-gonic__gin`) | Go + Docs/Config | 109 | 733 | 25.21 s | 733 block nodes (non-Python) |

### Live Query & Repo Group Results

| Query Scenario | Scope | Mode | Latency | Top Result |
| :--- | :--- | :--- | :---: | :--- |
| `URLSafeTimedSerializer loads` | `pallets__itsdangerous` | Hybrid | 75.1 ms | `src/itsdangerous/url_safe.py:79` (`URLSafeTimedSerializer`) |
| `BadTimeSignature` | `pallets__itsdangerous` | Exact | 8.0 ms | `src/itsdangerous/exc.py:36` (`BadTimeSignature`) |
| `/def\s+get_signature/` | `pallets__itsdangerous` | Regex | 9.2 ms | `src/itsdangerous/signer.py:15` (`SigningAlgorithm`) |
| `AsyncClient send redirects` | `encode__httpx` | Hybrid | 59.7 ms | `httpx/_client.py:1307` (`AsyncClient`) |
| `HTTPTransport` | `encode__httpx` | Exact | 14.1 ms | `httpx/_transports/default.py:135` (`HTTPTransport`) |
| `timeout -path:tests lang:py` | `encode__httpx` | Hybrid + Filters | 27.5 ms | `httpx/_config.py:72` (`Timeout`) |
| `Engine ServeHTTP router` | `gin-gonic__gin` | Hybrid | 58.1 ms | `gin.go:685` (`Engine.ServeHTTP`) |
| `RouterGroup` | `gin-gonic__gin` | Exact | 10.3 ms | `routergroup.go:1` (`routergroup.go:L1-50`) |
| `Middleware -path:test lang:go` | `gin-gonic__gin` | Hybrid + Filters | 34.1 ms | `context.go:176` (`Context.Handler`) |
| `cookies` (Group) | `requests,encode__httpx` | Hybrid (Group) | 30.1 ms | 12 hits across **both** `requests` & `encode__httpx` |
| `Content-Type` (Polyglot Group) | `encode__httpx,gin-gonic__gin` | Exact (Group) | 31.0 ms | 20 hits across **both** Python (`httpx`) & Go (`gin`) |

### Real-World Bugs Caught & Fixed During OSS Testing
1. **Changelogs/Docs outranking source definitions (`retrieval.py`, `fts_index.py`):** Down-ranked `CHANGELOG*` and Markdown/doc blocks behind source code implementations unless the user explicitly queries docs (`lang:md`, `path:docs`, or `"changelog"`).
2. **Multi-repo Group starvation in Exact/Regex mode (`fts_index.py`, `retrieval.py`):** Added fair round-robin repo interleaving across member repos so a large first repo cannot starve smaller or later-indexed group members.
3. **Go receiver method naming (`scanner.py`):** Added `_GO_METHOD_RE` so Go methods (`func (engine *Engine) ServeHTTP`) extract clean `Engine.ServeHTTP` / `Context.Handler` identifiers instead of raw line ranges.
4. **Windows `.git` read-only cleanup on re-clone (`index.py`):** Added `_force_rmtree` (`os.chmod(..., stat.S_IWRITE)`) so re-cloning an already-indexed GitHub repository succeeds cleanly on Windows.
