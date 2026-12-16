# 01 — grafcet.io deep analysis (observed live)

Method: opened the real editor (`/es/editor?example=tutorial`), dismissed the
onboarding tour, and exercised Draw mode, Simulate mode, every Menu tab, the
Export and Share dialogs, node editors, Tidy/Check, AI panel and Live panel.
Spanish UI; translations ours. **O** = observed working, **D** = documented on
site, **I** = inferred.

## 1. Positioning

- Header claim: *"GRAFCET — Dibujar · Simular · Exportar. Editor y simulador
  GRAFCET online, basado en IEC 60848 — dibuja y exporta gratis (PNG, PDF),
  simúlalo paso a paso."* **(O/D)**
- Social proof counter on home: "Ya 99.500+ GRAFCETs creados". **(O)**
- Site sections: Editor, Explorar (gallery), Símbolos, Ejercicios,
  Recomendaciones, Quiz, PRO, plus legal/company pages. **(O)**
- Explicitly *not* SFC/IEC 61131-3: GRAFCET is a technology-neutral sequence
  description language; SFC derives from it. **(D)**

### Free vs PRO limits (the pain points we will not copy) **(D/O)**

| | FREE | PRO |
|---|---|---|
| Editor | full | full |
| Simulation | up to 5 steps | unlimited |
| Cloud diagrams | 3 | unlimited (+ I/O tables) |
| Export | PNG/PDF **with watermark** | no watermark, SVG + WebP, transparent bg, PDF title block |
| Live hardware (Arduino/ESP) | — | coming soon, PRO |

GROUP PRO (schools): licence codes, no personal cloud storage.

Our differentiators map 1:1 onto the free-tier limits: **unlimited local
storage, no watermark, all export formats for everyone.**

## 2. Editor chrome (Draw mode = "Dibujar")

- Top-left: `grafcet.io` wordmark button (home). **(O)**
- Top-centre pill switch: **Dibujar | Simular | Live**. Below it an autosave
  status: amber dot + "Sin guardar" (Unsaved) → presumably "Guardado" when saved. **(O)**
- Top-right: **Ordenar y comprobar** (Tidy & check, magic-wand icon), **Undo
  (Ctrl+Z)**, **Redo (Ctrl+Y)** (disabled until an undo exists), **Menú (⋯)**. **(O)**
- Bottom palette (11 tools, icon + label): **Etapa, Transición, Acción,
  Comentario, Realimentación, Salto, Y/O, Orden, Encapsulación, Secuencia, IA**. **(O)**
  - "Orden" = forced command, "Secuencia" = macro-step sequence, "Salto" =
    jump pair, "Realimentación" = feedback/loop node. **(D)**
- Bottom-left small **[+]** card button: collapses/expands the palette zone. **(I from screenshot)**
- Bottom-left floating **Opinión** (feedback) button, toggleable in Settings. **(O)**
- Canvas: dotted (dot-grid) background, pan by dragging background, wheel zoom,
  **Ctrl+0** fit-all. No visible minimap/zoom slider in screenshots. **(O/D)**

## 3. Canvas interactions (documented + observed)

- Click a palette tool → element placed on canvas (click or drag-and-drop);
  **Alt+1…Alt+9** spawns at cursor. **(D)**
- Hover a node → connection handles appear; drag handle→target to connect;
  nodes also **auto-connect when brought close enough**. **(D)**
- Click a node → inline editor popover + handles + mini toolbar (info "¿Qué
  significa este nodo?", bookmark "Guardar en la tabla de E/S", rotate "Girar"
  on transitions, trash "Eliminar"). **(O)**
- Ctrl+C/V/X, Ctrl+drag duplicates, Ctrl+A select all, Ctrl+mouse area select,
  Delete/Backspace deletes, **200 undo steps**. **(D)**
- "Añadido rápido" (quick-add): ghost suggestion of the next element beside the
  selected one — a setting, on by default. **(O/D)**
- Tablet: touch palette scrolls horizontally, long-press drag moves with grid
  snap, two-finger zoom, export via Menu. **(D)**
- Guided tours: "¿Recorrido por el modo de dibujo?" and "…de simulación?"
  modals with *Empezar el recorrido / Ahora no*. **(O)**
- Autosave to browser; last **3 versions** restorable via Menu → Historial. **(D)**
- Dark mode (Claro/Oscuro/Sistema). **(O)**

## 4. Inline node editors (observed popovers)

Common pattern: black title bar naming the symbol + meaning, type-switcher
icon row, text input(s); floating mini-actions above the node. **(O)**

- **Step family** (step / initial step / enclosing step / macro step):
  4 type icons + number input. Titles e.g. *"Paso inicial – Punto de inicio de
  la secuencia"*, *"Paso – Paso simple en la secuencia"*. **(O)**
- **Transition**: type icons (standard/source/sink), left optional **name/
  comment** input, right **condition (receptivity)** input, quick-insert chips
  **`1` (= always true), `↑` rising edge, `↓` falling edge**, rotate (Girar)
  button, syntax hint *"! para negación… \n o Mayús+Intro para salto de línea"*. **(O)**
- **Action**: 7 type icons + label input; title bar shows current type name
  (e.g. *"Acción continua"*, *"Acción memorizada a la activación"*). **(O)**
- Handles: step = top/bottom (+right for actions); action = left/right;
  transition = top/bottom. **(O/D)**

## 5. Menú dialog (⋯) — 4 tabs **(O)**

- **Cuenta**: create account / log in (email, Google, or 8-char access code).
- **GRAFCETs**: *Nuevo GRAFCET*, *Importar* (click or drag file here),
  *Abrir GRAFCET de ejemplo*, current diagram card ("GRAFCET ACTUAL") with
  editable title (pencil), thumbnail preview, and **Compartir / Exportar /
  Etiquetas** icon buttons; cloud upsell banner for guests ("Guarda GRAFCET en
  la nube — Crea una cuenta gratuita…").
- **I/O (Beta)**: symbol tables — define recurring receptivities/actions/steps
  once (name, description, address e.g. `%E0.0`), insert anywhere with
  **Ctrl+Espacio**. Requires free account. **(O/D)**
- **Ajustes y más**: Idioma (Spanish shown), Apariencia Claro/Oscuro/Sistema,
  Pantalla completa (Esc exits), Atajos de teclado (F1), feedback-button toggle,
  Editor: *Crear automáticamente un paso al inicio*, *Añadido rápido*;
  Ayuda: *Ver onboarding de nuevo*; Historial/restore. **(O)**

## 6. Export dialog (observed closely — this is our key feature)

Entry: GRAFCET card "Exportar" button, or **Ctrl+E**. Two-pane dialog:
controls left, **live preview** right with format badge. **(O)**

- Format dropdown: **PNG · WEBP (PRO) · SVG (PRO) · PDF ·**
  project file **`.grafcetio`** · `.plcOpenXml` *(Próximamente — coming soon)*. **(O)**
- **PNG**: scale slider 10–100% with live pixel size (tutorial diagram:
  3688 × 4419 px @100%); PRO: transparent background, print dot-grid. **(O)**
- **PDF**: scale 10–100%, paper **A4/A3/A2**, orientation **Vertical/Horizontal**;
  PRO: dot-grid, **title block (cajetín)**; free footer watermark text
  *"Creado con grafcet.io"* visible on preview. Badge e.g. "PDF · 100% · A4 · Vertical". **(O)**
- Green download CTA labelled with format + size. **(O)**

⇒ Our export spec (doc 03) mirrors this, minus watermark/PRO gates entirely.

## 7. Share & labels **(O)**

- **Compartir GRAFCET**: (a) *Enlace corto* — unlimited size, needs free account;
  (b) *Enlace largo* — diagram encoded in URL (`/es/editor?g=eJ…`, zlib+base64
  shape), 8.000-char budget with counter, opens a copy (later edits don't sync).
- **Etiquetas de elementos**: download individual elements as "stickers"
  (per-element PNGs + *Descargar todo como PDF*) — for labelling cylinders,
  motors etc. on real equipment. Phase-3 nicety for us.

## 8. Simulate mode ("Simular") **(O + D)**

- Entering the mode auto-starts the initial step (green). Transport cluster:
  **Pausa / Reiniciar / Saltar a** (advance) **/ Detener**. **(O)**
- Right **Panel de simulación** auto-extracts every input variable from all
  receptivities (SJ1…SJ13, BG1, BG2, BG4 in the tutorial) — **no manual
  variable list**. Each gets a type selector **Pulsador** (momentary
  pushbutton: TRUE only while held) or **Interruptor** (latching toggle) and a
  big round press-button. **(O — verified: holding SJ1 advanced step 0→1)**
- **VARIABLES** section lists internal numerics (K1=0, M1=0) written by stored
  actions (`K1 := 1`). **(O)**
- State colours: active step/action = **green**; waiting transition =
  **yellow blinking**; condition true but upstream pending = green;
  simultaneous-true OR branches = **red conflict** (IEC 60848 violation). **(D/O)**
- Evaluated semantics (documented): edges `↑b1`/`↓b1`; on-delay `5s/X1`
  (true once step 1 active 5 s); off-delay `b1/3s`; step refs `X9`, macro refs
  `XM9`; numeric comparisons `[C1≥8]`, `[3≤C<10]`; all 8 action types;
  enclosing steps start/stop their partial GRAFCETs (nestable); macro-steps
  run expansion E→S automatically; source transitions fire once at start,
  sink transitions end a sequence; feedback nodes and jumps. **(D)**
- Inputs changeable live during simulation; timers run in real time. **(D)**
- Free tier simulation capped at 5 steps. **(D)**

## 9. Ordenar y comprobar (Tidy & check) **(O)**

Popover: **"Ordenar automáticamente"** button + validation result line
(✓ *"No se encontraron errores"* on the tutorial). Auto-layout algorithm and
the full error catalogue were not elicited — **gap for the recording**.

> **Session update (doc 07):** on a real WIP user diagram the wand button
> showed a red badge + label suffix `(4)`; the popover listed 4 issues —
> *"Falta una conexión" / "Falta una conexión abajo en la transición
> «30»"* (also «31», «35», «36») — each with a **Mostrar** locate button.
> Auto-layout run itself still uncaptured.

## 10. IA panel ("GRAFCET con IA", Beta) **(O)**

Not built-in generation. Flow: disclaimer ("resultados de IA externas — sin
garantía… revisa… IEC 60848") → **Copiar prompt** + shortcut buttons
**ChatGPT / Claude / Gemini** → user describes the process to an external AI
(optionally attaching a `.grafcetio`) → **Pegar resultado** imports the reply
back into the editor as a diagram. **(O)** — a zero-cost AI integration trick
worth copying in Phase 3. Exact prompt-template text not captured (**gap**).

## 11. Live mode ("GRAFCET en vivo en el hardware") **(O)**

Coming-soon PRO feature: connect Arduino/ESP, upload the GRAFCET, follow the
process live; waitlist by email. Out of scope for us unless desired.

## 12. File format `.grafcetio` (documented schema) **(D)**

JSON document:

```json
{ "version": "1.0", "createdWith": "grafcet.io",
  "createdAt": "2024-01-15T10:30:00.000Z",
  "nodes": [ … ], "edges": [ … ], "counter": 5 }
```

Node: `{ id, type, position:{x,y}, data:{…} }`. Types: `step`, `initialStep`,
`enclosingStep`, `macroStep`, `transition`, `startTransition`, `pitTransition`,
`action` (label, `actionType`, `time`, `condition`), `forcedCommand`
(same data shape as action), `andNode` / `orNode` (width, optional label),
`loopNode`, `startLoop`/`endLoop` (reference marker), `boxNode` (width/height,
top+bottom labels), `text` (text, font size, bold).

Action types: `continuous`, `set`, `reset`, `delayed`, `limited`, `pulse`,
`conditional`. (Symbols page additionally shows stored-on-event.)

Edge: `{ id, source, target, sourceHandle, targetHandle, type }` with types
`labeledEdge` (default), `defaultEdge`, `loopEdge`. Handles: `top`, `bottom`,
`left`, `right`; divergences use `handle-0…` (top) and `source-0…` (bottom). **(D)**

⇒ Decision (doc 04): adopt this format as our on-disk format, with our own
fields namespaced under `meta` so files stay exchangeable both ways.

## 13. Persistence & accounts **(O/I)**

- Guest autosave keys in localStorage: `grafcet-data`, `grafcet-current-id`,
  `grafcet-io-tables`, `grafcet-export-format`, `grafcet-live-setup-<id>`. **(O)**
- Accounts/cloud sync (PRO-required for unlimited): cookie/vendor list names
  **Supabase** (auth + storage), Paddle (billing), PostHog (analytics),
  Cookiebot. **(O)** — **I**: cloud diagrams live in Supabase tables.
- Diagram URLs carry the id: `/es/editor?id=<uuid>`. **(O)**

## 14. Keyboard shortcuts (documented) **(D)**

| Action | Keys |
|---|---|
| Select all / area | Ctrl+A / Ctrl+mouse |
| Copy · Cut · Paste | Ctrl+C · Ctrl+X · Ctrl+V |
| Undo · Redo | Ctrl+Z · Ctrl+Shift+Z / Ctrl+Y |
| Delete | Supr (Delete) |
| Spawn step/transition/action/text/loop/jump/AND/forced/box | Alt+1 … Alt+9 |
| Export | Ctrl+E |
| Fit view | Ctrl+0 |
| Shortcuts list | F1 |
| Close bar | Esc |

Plus observed: Ctrl+Espacio = I/O-table picker. **(O)**

## 15. Tech clues (what they built it with) **(O/I)**

- **React + React Flow** (`@xyflow/react`, historically reactflow): DOM classes
  `react-flow__node-step`, `-initialStep`, `-transition`, `-action`, `-orNode`,
  `-loopNode`, `-endLoop`, `-text`, handles `react-flow__handle-top` etc. **(O)**
- Accessibility-first: edges/nodes exposed as buttons ("Edge from step-1 to
  act-lampe"). **(O)**
- Next.js-era hosting on Vercel (CSP mentions `vercel.live`), Paddle licence
  keys, PostHog analytics. **(O)**

## 16. Not yet confirmed (for the screen recording — see doc 06)

- Exact drag/connect/auto-connect gestures & thresholds; quick-add ghost look.
- Auto-layout result on a messy diagram; validation error catalogue (trigger one).
- "Saltar a" semantics; Pulsador vs Interruptor edge behaviour in detail.
- IA prompt template text; blank-diagram defaults; palette collapse button;
  Explorar gallery content; PDF title-block fields; watermark placement.
