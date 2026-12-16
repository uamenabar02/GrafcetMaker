# GrafcetMaker — GRAFCET editor (IEC 60848)

Status: **Phase 1 MVP built and verified** (editor + library + export).
Decisions applied: desktop app with diagrams as files on disk, ES/EN
switchable UI, **no simulator, no IA features** (descoped by user).

## Download (latest version)

- **Installer (recommended):** [GrafcetMaker-Setup.exe](https://github.com/uamenabar02/GrafcetMaker/releases/latest/download/GrafcetMaker-Setup.exe)
- **Portable (no install):** [GrafcetMaker-Portable.exe](https://github.com/uamenabar02/GrafcetMaker/releases/latest/download/GrafcetMaker-Portable.exe)

Both links always resolve to the newest release. The build is unsigned, so
Windows SmartScreen may warn once (`Más información → Ejecutar de todas formas`).

## Run it

- **Desktop (recommended):** install from the [latest release](https://github.com/uamenabar02/GrafcetMaker/releases/latest)
  above (the Setup creates the Desktop shortcut), or use the
  `release\win-unpacked\GrafcetMaker.exe` build produced by `npm run dist:win`
  in a clone. On first run, pick the folder where your `.grafcetio` files
  will live — storage is unlimited (your disk). You can change folder anytime
  with **Carpeta…**.
- **Browser dev:** `npm run dev` → http://127.0.0.1:5173 (localStorage
  fallback library, or use **Carpeta…** with Chrome/Edge folder access).
- **Rebuild desktop:** `npm run dist:win` (unsigned; SmartScreen may warn).
- **Agent instructions:** `AGENTS.md` (root pointer) →
  `agent-instructions/AGENTS.md` (canonical). Rule #1 there is compulsory:
  after every packaged update, recreate the desktop shortcut and verify it
  by read-back (target + timestamps) in the same turn.

## What works in MVP

- Canvas editor (React Flow): all IEC symbols, palette click-to-place or
  drag-to-place with live ghost preview, Alt+1…9 spawn at cursor, drag
  handles to connect, orthogonal edges, inline editors
  (step/transition/action/divergence/box/text), quick-add “Crear”,
  copy/cut/paste/duplicate, multi-select, delete, 200-step undo/redo,
  Ctrl+S/E/0, F1 shortcuts, light/dark/system theme.
- Per-diagram I/O symbol table: manual entry, **import/export per PLC brand**
  (Siemens TIA XLSX/SDF/XML, Beckhoff CSV/XML, Omron CSV, Schneider CSV/XML;
  kind inferred from the address), undefined/unused/duplicate-address checks
  in the validation panel, and where-used counts. Symbols insert via Ctrl+Space.
- Library: unlimited diagrams as `.grafcetio` files in your folder (or
  browser storage fallback), thumbnails, search, tags, rename/duplicate/
  delete, import via picker or drag-and-drop (grafcet.io files included).
- Data safety: saves check the file's real modification time — if it changed
  on disk (another window / external edit) a conflict banner offers reload /
  keep-mine / save-as instead of silently overwriting. Deletes go to a
  restorable trash (`.grafcetmaker-trash\`), and the library can export a
  one-click **backup ZIP** of every diagram (+ symbols file).
- Validation (🪄 button with issue count + locate) and automatic tidy-layout.
- Export with live preview: **PNG** (scale, transparency, dot grid),
  **SVG**, **PDF** (A4/A3/A2, orientation, scale, optional title block) and
  **.grafcetio** project file — always without watermark. PDF is vector
  (jsPDF + svg2pdf) with a 300 dpi raster fallback, plus multi-page tiling
  at natural scale with 0/10 mm overlap.

## Develop

```powershell
npm install        # first time (approve electron/esbuild scripts if asked)
npm run dev        # browser dev server
npm run build      # typecheck + production build to dist/
npm run dist:win   # portable + NSIS installer to release/
npm test           # Vitest unit suite (synthetic fixtures in tests/fixtures/)
npm run smoke:desktop  # isolated packaged-app smoke test (no real data touched)
```

Layout: `src/domain` (model, i18n, validation/layout), `src/editor`
(canvas, dialogs), `src/export` (SVG renderer + PNG/PDF/file exporters),
`src/storage` (Electron folder / browser folder / local repositories),
`electron/` (desktop shell + filesystem IPC). Analysis docs below remain
the design record.

## What this project is

A personal tool to draw GRAFCET diagrams (IEC 60848) for automation projects,
following how [grafcet.io](https://www.grafcet.io/es) works, with two upgrades
over the original:

1. **Unlimited storage** — as many diagrams as you want, no account, no plan limits.
2. **Clean exports** — PNG/SVG/PDF (and the native project file), no watermark.

## Documents

| File | Contents |
|---|---|
| [`docs/01-grafcet-io-analysis.md`](docs/01-grafcet-io-analysis.md) | Deep analysis of grafcet.io as observed live in the browser: editor, menus, dialogs, simulator, export, sharing, AI, Live, limits, file format, tech clues. |
| [`docs/02-iec60848-domain-model.md`](docs/02-iec60848-domain-model.md) | The GRAFCET domain itself: symbols, receptivity grammar, action types, evolution/simulation rules, validation candidates. |
| [`docs/03-requirements.md`](docs/03-requirements.md) | Product requirements for *our* app: MVP / Phase 2 / Phase 3 scope, export & storage requirements, non-goals. |
| [`docs/04-architecture.md`](docs/04-architecture.md) | Recommended stack, data model, `.grafcetio` compatibility, simulation engine, export pipeline, storage/repository design, proposed repo layout. |
| [`docs/05-roadmap.md`](docs/05-roadmap.md) | Phased build plan with acceptance criteria, estimates, risks, test strategy. |
| [`docs/06-decisions-and-open-questions.md`](docs/06-decisions-and-open-questions.md) | Decisions only you can make + gaps the screen recording should cover. |
| [`docs/07-session-analysis.md`](docs/07-session-analysis.md) | **Guided session findings**: reconstruction of your real 8-minute grafcet.io workflow (event log), runtime format truths, your conventions, validation messages. |

## Evidence base

- Live browser exploration of `grafcet.io/es/editor?example=tutorial` (Spanish UI;
  the site states the German version is authoritative — wording here is our translation).
- Official pages: `/es` (home), `/es/funcionamiento`, `/es/formato-archivo`,
  `/es/simulador`, `/es/simbolos-y-reglas`, `/es/atajos-teclado`, `/es/pro`.
- Every feature below is marked **observed** (seen working), **documented**
  (official page), or **inferred** (not directly confirmed).

## Proposed project folder structure (tidy, from day one)

```
GrafcetMaker/
├─ README.md                  ← this file (index + status)
├─ docs/                      ← analysis, requirements, architecture, roadmap
│  ├─ 01-grafcet-io-analysis.md
│  ├─ 02-iec60848-domain-model.md
│  ├─ 03-requirements.md
│  ├─ 04-architecture.md
│  ├─ 05-roadmap.md
│  └─ 06-decisions-and-open-questions.md
├─ research/                  ← raw evidence: screenshots, notes, sample files
│  └─ samples/                ← example .grafcetio fixtures (simple_grafcet, tutorial)
├─ src/                       ← (Phase 1) application code
│  ├─ app/                    ← shell, routing, theme, i18n
│  ├─ domain/                 ← model, schema, receptivity parser, simulator, validation
│  ├─ editor/                 ← canvas, node types, edges, palette, inline editors
│  ├─ library/                ← diagram list/gallery, tags, thumbnails
│  ├─ export/                 ← SVG render, PNG, PDF, .grafcetio import/export
│  ├─ storage/                ← repository implementations (files / IndexedDB)
│  └─ shared/                 ← ui primitives, utils
├─ tests/                     ← unit/integration/visual tests
└─ examples/                  ← diagrams shipped with the app (empty start, tutorial…)
```
