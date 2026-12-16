# 03 — Requirements for our app (GrafcetMaker)

Goal: a personal GRAFCET tool for automation projects that matches
grafcet.io's drawing workflow, removes its limits, and adds truly unlimited
storage. **No building until docs/06 decisions are answered.**

## Principles

1. **Local-first, yours forever** — diagrams are files/records on your machine;
   no account, no subscription, no watermark, no feature gates.
2. **Format-compatible** — open grafcet.io's `.grafcetio` files and export back.
3. **Draw first** — the editor is the product; simulation is a multiplier.
4. **Export-grade output** — diagrams go into project documentation (PDF) and
   onto equipment labels; exports must be crisp at any size.

## Functional requirements

### FR1 — Editor canvas (MVP)

- Infinite dotted-grid canvas; pan (drag background), zoom (wheel/pinch),
  fit-to-content (Ctrl+0), snap-to-grid toggle.
- Palette of 11 tools mirroring grafcet.io: Step, Transition, Action, Text,
  Feedback, Jump, AND/OR divergence, Forced command, Encapsulation box,
  Sequence (macro). Click-to-place **and** drag-from-palette; Alt+1…9 spawn at cursor.
- Connections: hover handles, drag-to-connect, auto-connect on proximity,
  orthogonal edges with arrowheads, loop/jump edges.
- Inline editors per symbol (doc 02): step family (4 variants), transition
  (name + condition + `1`/`↑`/`↓` quick inserts + syntax hints), action
  (7–8 types + time + condition), divergence width, box labels, text styling.
- Selection: click, Ctrl+A, rubber-band; move, Ctrl+drag duplicate,
  copy/cut/paste, Delete; multi-select delete/duplicate.
- Undo/redo ≥200 steps; autosave with visible saved/unsaved status;
  restore previous versions (keep last N snapshots per diagram).
- Keyboard shortcuts = grafcet.io table (doc 01 §14) + F1 help dialog.
- Light/dark/system theme; ES/EN UI strings (i18n-ready; language TBD doc 06).

### FR2 — Library & unlimited storage (MVP) ⭐ explicit user requirement

- **Unlimited diagrams**: create/rename/duplicate/delete/search/tag; grid/list
  with live SVG thumbnails; sort by name/date; folders or tags (TBD doc 06).
- Storage must not be capped by design (no account tiers). Implementation
  options & recommendation in doc 04 §5 —final choice pending (doc 06, Q1).
- Import: `.grafcetio` files (button + drag-and-drop onto window), long-link
  URLs (`?g=…`) Phase 3; export project file anytime.
- Every diagram carries title-block metadata (title, author, project,
  revision, date) used by PDF export.

### FR3 — Export (MVP) ⭐ explicit user requirement

| Format | Requirements |
|---|---|
| **`.grafcetio`** (project) | Round-trip identical model; compatible with grafcet.io. |
| **SVG** (image/vector) | Standalone, fonts embedded/outlined-safe, exact IEC glyphs; transparent or white bg option. |
| **PNG** (image) | Scale slider 10–400% with live px dimensions; transparent-bg option; print-dot-grid option; preview before download. |
| **PDF** | Paper A4/A3/A2 (+ Letter?), portrait/landscape, 10–100% scale, fit-page option; optional **title block** (title/author/date/drawing no/revision); optional dot-grid; **no watermark, ever**. Vector preferred, 300 dpi raster fallback. |

- Export pipeline renders from the model as pure SVG (not a canvas screenshot),
  so PNG/PDF/SVG/thumbnails always match. See doc 04 §4.
- Phase 3: element-label stickers (per-element PNG sheet + PDF) like grafcet.io.

### FR4 — Examples & onboarding (MVP, light)

- Ship `simple_grafcet` (start/stop LED-style minimal) and the `tutorial`
  diagram as editable examples (recreate from grafcet.io tutorial semantics).
- First-run hint tour (dismissible, restartable in Settings) — minimal version.

### FR5 — Simulator — ❌ DESCOPED (user decision 2026-12-14)

> User: *"I will not simulate, I am not interested in that section."* No
> simulation mode will be built. The spec below is kept only as reference
> (it documents grafcet.io's behaviour, analysed in docs 01–02).

- Transport: Play/Pause, Restart, Step-advance ("Saltar a"), Stop.
- Auto-extracted input panel from receptivities: momentary (Pulsador) /
  latching (Interruptor) per variable; numeric VARIABLES section (K1, M1…)
  editable; comparisons `[C<5]`.
- IEC evolution incl. AND/OR, feedback, jumps, enclosing/macro/forced,
  source/sink; 8 action types; edges, on/off delays, step refs `X#`/`XM#`.
- Colours: green active, yellow blinking waiting, green condition-met,
  red conflict. Real-time timers.

### FR6 — Extras (Phase 3)

- Auto-layout ("Ordenar") + validation panel ("comprobar") with clickable errors.
- I/O symbol tables (named inputs/outputs/steps, Ctrl+Space insert).
- Share long-link (URL-encoded, char counter) — short links only if a server ever exists.
- ~~AI copy-paste workflow~~ — **descoped 2026-12-14** (user: not interested in IA features).
- Touch/tablet editing parity; PWA/offline install if web platform chosen.

### Non-goals (unless you ask later)

Simulation mode and IA features (explicitly descoped by user 2026-12-14).
Accounts/cloud sync, payments, community gallery, hardware Live (Arduino/ESP),
PLC → SFC code generation, PLCopen XML export (grafcet.io lists it as
"coming soon" — reconsider in Phase 3+).

## Non-functional requirements

- **Performance**: open/pan/zoom a 200-node diagram smoothly; export <2 s.
- **Reliability**: never lose work — autosave + version snapshots + export file.
- **Portability**: project files are plain JSON you can version-control.
- **i18n-ready**: all UI strings externalised (ES first? — doc 06 Q3).

## Acceptance criteria (MVP definition of done — detail in doc 05)

1. Recreate the tutorial diagram by hand in the editor; export PNG/PDF/SVG
   that visually match grafcet.io's symbol rendering.
2. Save ≥100 diagrams in the library; close/reopen the app; all intact.
3. Import a grafcet.io-exported `.grafcetio`; edit; re-export; grafcet.io
   re-opens it without loss.
4. Undo/redo, copy/paste, multi-select, keyboard spawn all work per doc 01 §14.
