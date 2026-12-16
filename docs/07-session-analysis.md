# 07 — User session analysis (guided recording, 2026-12-14)

Evidence: event recorder installed in the shared grafcet.io tab; user drove
the app for **474 s (7.9 min), 1,613 events** (171 pointerdown, 278 dragmove,
126 click, 242 keydown, 215 input, 149 focus, 36 change, 5 wheel, 228 DOM
batches). Raw log: `research/recordings/events-session1.json`; final model:
`research/recordings/model-session1.json`. Diagram built: **`kinetic-capacitor-5ab8`**
(auto-generated name on create: `<word>-<word>-<hex4>`), 18 nodes / 16 edges,
work-in-progress (4 dangling transition bottoms).

## 1. What the user actually built

```
0 (initial) ─1̲─► 10 [WAIT PP1] ─PP1/10─► 20 [CHECK STATE] ─► ══AND-split(700px)══
   ├─► 30 [REG[1].FULL + REG[1].OK?] ─YES/30─► (∅)   NO/31─► (∅)
   └─► 35 [REG[1].FULL?]─[REG[1].OK?] ─YES/35─► (∅)  NO/36─► (∅)
     + free text "COMENTARIO 1"
```

## 2. Workflow reconstruction (timestamped phases)

| Time | Actions (observed) |
|---|---|
| 22–24 s | Menú → **Nuevo GRAFCET** → confirm warning card *"Sin guardar, ¿crear un nuevo GRAFCET igualmente?"* → new diagram auto-named, pre-seeded with **initial step 0 + a transition labelled `1̲`** (1 + combining underline — semantics unresolved, probably their "always true" marker). |
| 27–30 s | Wheel zoom-in ×4; pan by dragging background; palette click → **click-to-place** step, inline input focused. |
| 33–42 s | Type `10` + Enter (step). Place action, type `WAIT PP1` + Enter (lowercase attempt deleted & retyped uppercase). |
| 45–56 s | Click transition → editor: condition `10` (right), then click **Comentario** field → name `PP1` (left). So their convention: **left name = signal/branch, right = numeric condition code**. |
| 64–102 s | Drag from handles to spawn/connect; place **AND-split**, open its editor, set numeric **width 248→250**; delete a wrong edge; delete a misplaced action; place step `20`, action `CHECK STATE`. |
| 104–141 s | Place step 30; type long action `REG[1].FULL + REG[1].OK?` (with in-text Ctrl+C/V fragments). |
| 144–172 s | AND-split width tweaks (310, 328…); **Ctrl+C/Ctrl+V duplicates the action node** for step 35, then text-edit the copies down to `REG[1].FULL?` and append a second action `REG[1].OK?` **chained action→action** to the right. |
| 193–254 s | Wheel zoom-out; place transitions under 30: names `YES`/`NO`, conditions `30`/`31`; free text `COMENTARIO 1`; step `35` renumbered from a copy. |
| 255–299 s | Transition `35` (YES) + `36` (NO) created similarly; several handle-top drags create **reversed edges** (transition.top → step.bottom) — likely auto-connect side-effects while wiring the NO branches (still WIP). |
| 306–342 s | Experiments **deleted**: loopNode placed+Delete; endLoop with marker `CICLO 2` typed, then deleted. |
| 345–397 s | **Encapsulation boxes**: place box, editor fields **"Número del bloque"** = 1, **"Nombre del bloque"** = `PINZA IZQUIERDA`; **Ctrl+C/V copies the box**, renumber 2, rename `PINZA DERECHA`; both boxes later deleted (430–436 s, Delete + *Eliminar* mini-action). |
| 408–428 s | Edge cleanup (Delete on edges); tooltip observed: *"Arrastra el extremo de la conexión a la línea…"* — edge-endpoint dragging onto lines (AND-split handles are position-based, see §3). AND-split width re-tweaked 261→259 (later drags → final 700). |
| 441–473 s | Delete a spare AND-split; click transition → **"Crear"** quick-add button in its popover; Ctrl-heavy segment (Ctrl+drag duplication attempts ≈456 s); palette `Divergencia Y` creates an **andNode**, deleted seconds later via *Eliminar*. |
| end | Diagram left WIP with 4 unconnected transition bottoms. **Not used during the recorded portion:** Simular, Live, Export dialog interactions, IA panel, Compartir/Etiquetas, I/O tables, Alt+spawn, F1, auto-layout run, file import/export clicks. (Persisted `exportSettings` show their usual export preset: PDF, A4 portrait, 100 %, no grid, title block off.) Immediately afterwards the user exported PNG and PDF; those output artifacts were recovered and analysed separately in §3A below. |

## 3. New technical discoveries (runtime truth vs docs)

1. **Autosave ≠ export file.** localStorage `grafcet-data` is raw React Flow
   state: `{name, nodes, edges, nodeCounter, exportSettings}`; nodes carry
   measured `width/height`, `selected`, `dragging`, `positionAbsolute`.
   The `.grafcetio` export presumably strips these. **Our format (doc 04)
   stays the clean documented subset + `meta`.**
2. **Node IDs**: seeded nodes `initial-step-0`, `transition-0`; user-created
   `<type>-<epochMs>-<7-char random>` (e.g. `step-1797256486140-q6nz7hj1t`).
   Edge ids `e-<source>-<target>` for clean edges; React Flow generated
   `reactflow__edge-…` ids (with `style:{stroke:var(--edge-stroke),strokeWidth:3}`,
   `deletable:true`, optional `data.waypoints[]` for routed bends) for others.
3. **Runtime divergence types are `andSplit`/`andNode`**… user-created final
   node type is **`andSplit`** (docs call it `andNode`). There are likely
   `andJoin`, `orSplit`, `orJoin` runtime types too (palette "Y/O" creates
   split on placement; joins form on convergence). **Gap:** confirm join
   type names from a completed AND/OR convergence or the export file.
4. **Divergence handles are positional**: `handle-N` / `source-N` where N ≈
   attachment x-offset in 10 px units (`source-66` above step 35 at x≈1060
   on a bar at x=430). Dropping an edge onto the bar creates the handle there;
   bar width is a numeric field (`data.width`, final 700) and/or drag-resized.
5. **Actions chain**: an action's right handle can connect to another action's
   left handle (multiple outputs per step, left→right sequence). Action
   width auto-measures text (`lastMeasuredWidth`, min ≈189 px); step = 60×60,
   transition = 84×90 at 10 px grid multiples (spine x=400, y-steps of 90).
6. **Transition data**: `{label: <condition>, comment: <left name>}`.
   User convention: condition = short numeric code (`10`, `30`, `31`…),
   comment = branch/signal (`PP1`, `YES`, `NO`).
7. **Box editor fields**: `Número del bloque`, `Nombre del bloque`
   (e.g. 1 / PINZA IZQUIERDA). Box copy via Ctrl+C/V then renumber/rename.
8. **Validation UX (captured live on this WIP diagram)**: wand button label
   becomes `Ordenar y comprobar (4)` with red count badge; popover lists one
   card per issue — `Falta una conexión` / `Falta una conexión abajo en la
   transición «30».` — each with a **Mostrar** (locate/target) button;
   `Ordenar automáticamente` button pinned on top. Our validator (doc 02 §6)
   should mirror these message shapes: *missing connection below/above X*.
9. **Export preset persisted in model**: `exportSettings {format:"pdf",
   scale:100, transparentBg:false, includeDotGrid:false, paperSize:"a4",
   orientation:"portrait", titleBlock:{enabled:false, title, creator, date,
   project, company, filename}}` → **title-block fields = title, creator,
   date, project, company, filename**.
10. **Edge-endpoint drag**: hovering/selecting edges offers dragging an
    endpoint onto another line (tooltip above) — needed to re-attach AND/OR
    branch edges at new x positions.
11. **"Crear" quick-add button** appears in the transition popover (creates
    the next element downstream) — matches the "Añadido rápido" setting.
12. Typing flow: place element → inline input auto-focused with text
    selected → type → **Enter confirms** (CHANGE event), Esc/blur cancels;
    Delete key deletes selected node *or* edge (focus-dependent);
    *Eliminar* mini-action is the mouse alternative.

## 3A. Export artifacts recovered after the recorder was stopped

The click-by-click export interaction was **not** captured in
`events-session1.json`: the recorder had already been frozen at 1,688 events
before the user exported. However, the resulting files were found in the
user's Downloads folder and copied to `research/exports/`:

- `kinetic-capacitor-5ab8.png` — 177,982 bytes, written 15:06:05.
- `kinetic-capacitor-5ab8.pdf` — 124,163 bytes, written 15:06:22.
- `kinetic-capacitor-5ab8-pdf-embedded.jpg` — derivative extracted from the
  PDF for inspection (not a separate user export).

### PNG findings

- Canvas: **2928 × 1900 px**, RGBA container but alpha is uniformly 255, so
  the visual background is opaque white in this export.
- The diagram itself occupies approximately x=139–2717, y=200–1539. A blank
  band follows, then the centred grey watermark **“Creado con grafcet.io”**
  around y=1800–1875. Thus the PNG watermark is baked into the raster.
- The PDF's embedded diagram image is exactly 160 px shorter (1740 px high),
  which strongly suggests the PNG adds a separate bottom watermark strip to
  the same underlying 2928 px-wide rendering.

### PDF findings (implementation evidence)

- Producer: **jsPDF 4.2.1**; creation date `D:20261214150619+01'00'`.
- Exactly **one page**, A4 portrait: 595.28 × 841.89 pt (210 × 297 mm).
- The page contains **no vector drawing operations** for the diagram. Its
  only diagram content is one DeviceRGB JPEG XObject (`DCTDecode`) of
  **2928 × 1740 px**, extracted above for visual inspection.
- Image placement rectangle: x=28.35 pt, y=243.91 pt, width=538.59 pt,
  height=320.06 pt — i.e. 10 mm left margin, 86.0 mm from the top,
  190.0 × 112.9 mm overall. Across 190 mm, 2928 px is ≈391 dpi.
- The only extractable text object is the watermark
  **“Creado con grafcet.io”**, centred near the bottom around y=285.5 mm.
  All step/action/transition labels are pixels inside the JPEG, not
  selectable PDF text. (The embedded font list is jsPDF's standard Base-14
  set; it does not imply the diagram labels are text objects.)

### Implication for GrafcetMaker

grafcet.io's PDF path is therefore: render/flatten the diagram to a
high-resolution raster, embed that JPEG in a one-page jsPDF document, then
add a native text watermark for free exports. GrafcetMaker should keep the
convenient A4 fitting behaviour but deliberately improve the output:
generate a **true vector PDF** from the same SVG renderer, with selectable
text and no watermark. If a raster fallback is ever needed, resolution
should be calculated from physical page size (≥300–600 dpi), not copied as
a fixed pixel width.

## 4. User conventions (design our defaults around these)

- Steps numbered **by tens** with gaps (10, 20, 30, 35, 36…) for later inserts.
- Actions in **UPPERCASE** imperative short phrases; conditions numeric codes;
  comments/branch names uppercase (`YES`/`NO`, `COMENTARIO 1`).
- Heavy **Ctrl+C/V duplication** of actions and boxes instead of re-creating.
- Works top-down; leaves transitions dangling while developing branches;
  relies on the validation badge count to track completeness.
- Experiments freely (loop/jump/boxes/extra divergences placed, inspected,
  deleted) — undo/delete must be effortless.

## 5. Still uncovered (offered as follow-up capture)

Export-dialog click sequence (output artifacts now captured in §3A),
auto-layout run on `kinetic-capacitor-5ab8`, join-type names (complete an
AND convergence), the `1̲` initial-transition meaning, Alt+1…9 spawn, and
share long-link. Simulator and IA remain captured as reference behaviour
only because the user explicitly descoped both.
