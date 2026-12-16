# 05 — Roadmap (build only after doc 06 decisions)

Estimates in focused days for one developer; phases are independently
shippable. Phase 1 alone satisfies the explicit ask (draw + unlimited
storage + PDF/image export).

## Phase 0 — Foundations (1–2 d)
- Repo scaffold (Vite/React/TS), tidy structure per README, lint/format, CI-less local scripts (`dev/build/test`).
- Domain core: model + Zod schema, `.grafcetio` import/export, receptivity
  parser + evaluator + variable extraction (unit-tested, doc 02 grammar).
- **Exit**: round-trip a grafcet.io file byte-stable at model level.

## Phase 1 — Editor + Library + Export MVP (8–12 d)
- Canvas shell: React Flow, dot grid, pan/zoom/fit, snap, theme.
- All 16 node types rendered to IEC fidelity; palette (click + drag),
  Alt+1…9 spawn; handles, drag-connect, auto-connect-on-proximity.
- Inline editors (step/transition/action/divergence/box/text) + mini-actions.
- Selection ops, copy/cut/paste/duplicate, Delete, undo/redo (200), autosave
  status, version snapshots (last 3+ per diagram).
- Library over repository (§storage decision): list/grid, create/rename/
  duplicate/delete, search, tags, SVG thumbnails, import (file + drag-drop).
- Export: model→SVG renderer; PNG (scale/transparent/grid + preview),
  SVG, PDF (A3/A4/A2, orientation, scale, title block, no watermark).
- Examples: minimal `simple_grafcet` + tutorial recreation; shortcuts dialog (F1).
- **Exit criteria** = doc 03 acceptance criteria 1–4; visual snapshot tests
  for every symbol in PNG/PDF.

## Phase 2 — Simulator ~~(4–6 d)~~ ❌ CANCELLED

> Descoped by user 2026-12-14 ("I will not simulate"). Spec retained below
> for reference only; do not schedule.
- Pure engine (doc 04 §3) + golden fixtures; transport controls.
- Auto input panel (Pulsador/Interruptor), VARIABLES numerics, live edits.
- Colours incl. red conflicts; timers/edges/comparisons; enclosing/macro/forced.
- **Exit**: tutorial diagram simulates SJ1→…→loops exactly; forced-command
  and enclosing fixtures pass.

## Phase 3 — Power features (5–8 d, à la carte)
- Auto-layout + validation panel (clickable issues, doc 02 §6 rules).
- I/O symbol tables + Ctrl+Space picker.
- Element-label stickers (PNG sheet + PDF).
- Long-link sharing (`?g=…` + char counter).
- ~~AI copy-paste panel~~ — descoped 2026-12-14 (user not interested in IA).
- Touch parity polish; PWA install/offline (if web); PLCopen XML export study.

## Explicitly later / only if asked
Accounts & cloud sync, short links, hardware Live, community gallery, codegen.

## Test strategy
- **Unit**: receptivity parser/evaluator (every operator, edge, delay,
  comparison), simulator rules (doc 02 §4 each a fixture), schema import
  repair, export bbox math.
- **Visual**: Playwright screenshots of example diagrams exported to
  PNG/PDF/SVG per symbol; diff vs golden renders.
- **E2E**: draw tutorial → save → reopen → simulate SJ1 → export PDF page count.
- **Manual**: the doc 03 acceptance list on a real project diagram of yours.

## Risks recap
Edge routing aesthetics, PDF vector conversion, React Flow editor UX fights —
mitigations in doc 04 §7. Biggest unknown is platform/storage (doc 06 Q1),
which is why Phase 0/1 must not hard-code a repository implementation.
