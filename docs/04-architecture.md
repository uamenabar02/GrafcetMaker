# 04 — Architecture & data model

Recommendations only — final platform choice is doc 06 Q1. The domain,
model, simulator and export layers are identical under every option.

## 1. Recommended stack (web-first, local-first)

| Layer | Choice | Why |
|---|---|---|
| Language/framework | **TypeScript + React + Vite** | grafcet.io proves this stack; biggest hiring/doc ecosystem; fast dev loop. |
| Canvas | **React Flow (`@xyflow/react`)** with custom node components | Handles pan/zoom/selection/handles/edges; grafcet.io's DOM classes confirm it. Custom nodes render each IEC symbol. |
| State | **Zustand** (or Redux Toolkit) | Simple store for diagram + UI + simulator; undo via history middleware (snapshot model, cap 200). |
| Validation | **Zod schemas** for the file format | Import safety + TS types from one source. |
| Export | Custom **model→SVG renderer** + `pdf-lib`/`svg2pdf.js` + canvas raster | See §4. |
| Tests | Vitest (unit), Playwright (e2e + visual export snapshots) | Parser/simulator need golden tests above all. |

Alternatives considered: full custom SVG editor (weeks of pan/zoom/edge work
React Flow already solves — rejected); Svelte Flow (viable, smaller ecosystem —
rejected unless platform decision flips); Excalidraw/tldraw forks (domain
mismatch: freeform shapes ≠ typed IEC graph — rejected).

## 2. Data model (`.grafcetio`-compatible, our extensions namespaced)

```ts
interface GrafcetFile {           // on disk, v1.0 compatible
  version: "1.0";
  createdWith: string;            // "GrafcetMaker" (ours) — reader accepts "grafcet.io"
  createdAt: string;              // ISO 8601
  counter: number;                // id allocator per type prefix
  nodes: GrafcetNode[];
  edges: GrafcetEdge[];
  meta?: {                        // OUR extension (ignored by grafcet.io)
    app: "GrafcetMaker";
    titleBlock?: { title; author; project; drawingNo; revision; date };
    tags: string[];
    ioTable?: IoEntry[];          // Phase 3
  };
}
type NodeType = "step"|"initialStep"|"enclosingStep"|"macroStep"
  | "transition"|"startTransition"|"pitTransition" | "action"|"forcedCommand"
  | "andNode"|"orNode" | "loopNode"|"startLoop"|"endLoop" | "boxNode" | "text";
interface GrafcetNode { id: string; type: NodeType; position: {x,y}; data: NodeData }
interface GrafcetEdge { id; source; target; sourceHandle; targetHandle;
  type: "labeledEdge"|"defaultEdge"|"loopEdge"; label?: string }
```

- `data` per type exactly as grafcet.io documents (doc 01 §12) + optional
  `width/height` where the symbol is resizable (divergences, boxes).
- **Compatibility rule**: we write only fields grafcet.io understands at top
  level; everything GrafcetMaker-specific lives under `meta`. Import:
  tolerant reader (default missing fields, repair unknown handles).
- In-memory extends the file with `title`, timestamps, version-history handled
  by the storage layer, not the file.

## 3. Module design

- `domain/model.ts` — types + Zod schema + import/export (de)serialisation.
- `domain/receptivity.ts` — tokenizer + recursive-descent parser (grammar in
  doc 02 §2) → AST; variable extraction; evaluator against a state snapshot.
- `domain/simulator.ts` — **pure** engine: `createSim(model)`, `tick(nowMs)`,
  `setInput(name, value, mode)`, `getState()` → {activeSteps, activeActions,
  waitingTransitions, conflicts, variables}. No React — unit-testable with
  golden fixtures (tutorial diagram = fixture #1). Handles timers, edges,
  stored vars, enclosing/macro/forced expansion (flatten partial diagrams).
- `domain/validate.ts` — rules from doc 02 §6 → issue list with node refs.
- `domain/layout.ts` (Phase 3) — layered tidy-layout: rank by longest path
  from initial/source, branch columns for AND/OR, actions pinned right.
- `editor/*` — React Flow canvas, 16 custom node components (thin views over
  model), edge component (orthogonal routing), palette, inline editors,
  toolbar/menus, shortcuts.
- `export/renderSvg.ts` — **pure function model→standalone SVG string**
  (bbox measure, all glyphs drawn as SVG primitives) — the single source of
  truth for PNG/PDF/SVG/thumbnails.
- `storage/*` — `DiagramRepository` interface (`list/get/put/delete/search`)
  with implementations per platform decision (§5).

## 4. Export pipeline

```
model ──► renderSvg(model, opts{bg, grid, titleBlock, simState?}) ──► SVG string
SVG ──► PNG : <img> + canvas @scale (transparent optional)
SVG ──► PDF : svg2pdf.js → vector pages (A4/A3/A2, orientation, scale, title block frame)
SVG ──► file: Blob download (.grafcetio = JSON.stringify(model))
```

- Rendering from the model (not DOM screenshots) guarantees identical output
  in thumbnails, exports and print — and makes visual snapshot tests trivial.
- Evidence from the user's real grafcet.io export (doc 07 §3A): their PDF is
  generated with jsPDF and embeds a 2928×1740 JPEG; the diagram is not
  vector content and its labels are not selectable text. GrafcetMaker will
  deliberately diverge: primary PDF output is vector from `renderSvg`.
- PDF fallback: if vector conversion mangles a glyph, rasterise based on
  physical output size at ≥300–600 dpi, rather than using a fixed pixel width.
- Title block drawn as SVG at page corner when enabled (fields from `meta`).

## 5. Storage — making "unlimited" literally true (decision Q1)

| Option | Unlimited? | Trade-off |
|---|---|---|
| **A. Local files app (Tauri/Electron)** | ✅ Disk-bound only | Native folder picker; diagrams = `.grafcetio` files in *your* project folders; best match for "my automation projects". Heavier to build/sign. |
| **B. Browser app + IndexedDB** | ⚠️ Quota-capped (~50–60 % disk, evictable) | Zero install, PWA-offline; export-all backup mitigates; quota errors possible with 1000s of diagrams (still huge headroom: JSON diagrams are KBs). |
| **C. Browser app + File System Access folder** | ✅ Disk-bound (Chromium) | Pick a folder once (e.g. `…\GrafcetMaker\diagrams\`); plain files; needs Chrome/Edge; permission prompts. |
| **D. Own tiny backend + DB** | ✅ Server-bound | Accounts/sync/short-links possible; you maintain a server forever — contradicts local-first goal. |

**Recommendation**: build the web app (B/C) with a repository abstraction so
A or C can slot in without touching editor code; default storage = picked
local folder when available (C), else IndexedDB (B). Decide at doc 06 Q1.

## 6. Proposed repo layout (mirrors README tree)

`src/{app,domain,editor,library,export,storage,shared}`, `tests/`,
`examples/` (shipped diagrams), `research/samples/` (grafcet.io fixtures —
note: use only as test inputs, don't redistribute its tutorial verbatim
beyond personal use).

## 7. Key risks & mitigations

| Risk | Mitigation |
|---|---|
| React Flow node editors fighting drag/selection | `nodrag` handles/inputs, popovers outside node tree (portal), like production apps do. |
| Orthogonal edge routing around AND/OR branches | Route with midpoint stubs from handles; Phase-3 auto-layout keeps it tidy. |
| PDF vector fidelity (fonts/glyphs) | All text as SVG `<text>` with bundled font; snapshot-test every symbol; raster fallback. |
| Simulator edge cases (simultaneous firing, forced/enclosing) | Pure engine + golden fixtures per rule (doc 02 §4); conflict detection test. |
| `.grafcetio` drift if grafcet.io changes format | Tolerate unknown fields; our writer stays at documented v1.0 subset. |
