# CodeSeek Showcase

Product landing page for **CodeSeek** — a local-first code search and exploration tool that indexes repositories on your machine and answers questions in your browser without sending source code to external clouds.

## Design System

- **Aesthetic:** Neo-Tactile Editorial Brutalism (strictly isolated from the Dark Slate IDE in `../frontend`)
- **Palette:** Warm Parchment (`#f4f3eb`), Forest Moss (`#0a1f10`), Dark Swamp (`#07160c`), Acid Lime (`#68f12b`), Aged Brass (`#dad0a7`), Parchment Ivory (`#f2f2ea`)
- **Typography:** `Phudu` (display headings), `Inter` (body copy), `JetBrains Mono` (code & technical labels)

## Key Sections

1. **Hero & Live Sample Search (`Hero.tsx`)** — Auto-sweeping highlighter intro headline, browser WebGPU readiness note, instant local search across bundled open-source snippets, and 3 clickable preset questions.
2. **Three Core Benefits (`ArchitecturePillars.tsx`)** — Interactive cloud-snooping eye with a slam-shut **`BLOCKED · LOCAL ONLY` privacy shutter** (`TrackingEye.tsx`), interactive **repo-group pills** filtering cross-language examples, and `MosaicTileReveal.tsx` tiles scattering to uncover a 3-hop static call circuit.
3. **Torn Code Strips → Magnetic Blueprint (`ChunkComparisonVisualizer.tsx`)** — One compact function physically ripped into 3 jagged, tilted paper fragments that magnetically spring-snap together into an intact Whole-Function Blueprint on hover or click.
4. **Full-Bleed Parser Vortex 3D Code Map (`StrataShowcase.tsx` + `StrataShowcaseCanvas.tsx`)** — Distilled full-bleed Three.js stage (complementing the studio's default 2D Layered Flow & 3-column Call-Chain Trace) where monospace syntax tokens spiral into an overhead Parser Ring, stamp 4 architecture layers, extrude wireframe-outlined monoliths, link call arcs, and gently orbit alongside a single synced story caption.
5. **Interactive `'Wi-Fi OFF'` Faraday Cutaway (`ArchitectureFlow.tsx`)** — Sculptural laptop cutaway sealed inside an Acid Lime Faraday ring (with a readable stacked mobile fallback) and a chunky `Wi-Fi: ON / OFF` switch that physically unplugs the cloud cord while cached local search, WebGPU/Ollama AI, and 2D/3D maps keep running.
6. **Quick Start & High-Level Stack (`TerminalQuickStart.tsx`, `Footer.tsx`)** — Split 3-step local setup (`Clone & Install`, `Terminal 1 — Local Backend`, `Terminal 2 — Studio UI`), repository link, and high-level stack (`React, TypeScript & Tailwind CSS`, `Python, FastAPI & SQLite / LanceDB`, `2D Flow & 3D Maps`, `Browser WebGPU & Local Ollama`).

## Development

```bash
npm install
npm run dev      # Starts Vite dev server (default http://localhost:5173)
npm test         # Runs Vitest suite
npm run build    # Type-checks with tsc and builds production bundle
```
