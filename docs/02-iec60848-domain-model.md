# 02 — GRAFCET domain model (IEC 60848)

What the editor must represent and the simulator must evaluate. Symbol facts
from grafcet.io's "Símbolos y reglas" page (documented) + observed tutorial.

## 1. Symbols

| Symbol | Rendering | Data | Notes |
|---|---|---|---|
| **Initial step** | Square, **double border** | number (free, usually `0`) | Active at initialisation. Exactly one at top level expected. |
| **Step** | Square, single border | number | Active ⇒ its actions execute. Numbers ascending (convention, free). |
| **Transition** | Horizontal bar; receptivity **right**, optional name **left** | condition string | Fires only when upstream step(s) active **and** receptivity true. |
| **Source transition** | Bar open at top | condition | Starts a sequence, fires once per simulation start. |
| **Sink transition** | Bar open at bottom | condition | Ends sequence; deactivates upstream step. |
| **Action** | Box **right of its step**, connector line; type glyphs at edges | label, type, time, condition | See §3. |
| **OR divergence/convergence** | **Single** horizontal line | width | Alternative branches; receptivities must be mutually exclusive. |
| **AND divergence/convergence** | **Double** horizontal line | width | Parallel branches; evolution continues only when *all* branches complete (convergence synchronises). |
| **Feedback (loop node)** | Vertical line + upward triangle arrow | reference marker (`*`, `A`…) | Two loop nodes with same marker replace a long feedback line. |
| **Jump** | Start/dest symbols joined by shared marker | marker | Jump back to an earlier step without drawing the line. |
| **Enclosing step** | Rectangle with **two vertical lines** | number | Activating it activates its partial GRAFCET(s); deactivating stops them (nestable). |
| **Encapsulation (box)** | Frame around partial GRAFCET; number top, name bottom (e.g. `1 / G1`) | w/h, labels | Holds the partial diagram of an enclosing step; may contain its own initial step. |
| **Macro-step** | Rectangle with **two horizontal lines**, `M<n>` | number | References a partial GRAFCET traversed fully: entry step marked `E<n>`, exit `S<n>`. |
| **Forced command (orden de forzado)** | Double-border box attached to a step | designation, type, time, condition | Forces another GRAFCET: `G1 {}` empty · `G1 {4}` only step 4 · `G1 {*}` freeze · `G1 {INIT}` initialised. |
| **Text/comment** | Free text | text, font size, bold | Quoted comments in receptivities/actions; free annotations on canvas. |

## 2. Receptivity (transition condition) grammar

Observed syntax (must parse & evaluate; identifiers are user variables):

```
expr        := orExpr
orExpr      := andExpr ( "+" andExpr )*
andExpr     := unary ( ("*" | "·") unary )*
unary       := "!" unary | primary
primary     := IDENT | STEPref | "(" expr ")" | edge | delayed | compare | "1"
edge        := ("↑" | "↓") IDENT                      // rising / falling edge of input
delayed     := TIME "/" STEPref                        // 5s/X1 : true 5 s after step 1 activated
             | IDENT "/" TIME                          // b1/3s : stays true 3 s after b1 falls
STEPref     := "X" number | "XM" number                // step / macro-step active
compare     := "[" comparison "]"                      // analog: [C1<5] [Temp>20] [3≤C<10] [C1=8]
TIME        := number ("s"|"ms"|"min"…)
```

- `1` = always true (immediate transition once upstream active). **(O/D)**
- `!` negation, `+` OR, `*`/`·` AND, parentheses. **(D)**
- Comments: quoted strings `"…"` inside conditions/actions. **(D)**
- Input-variable extraction (for the simulator panel): every identifier that
  is not a step-ref, keyword, time or comparison operand-on-left-free — i.e.
  free boolean inputs. grafcet.io derives Pulsador/Interruptor cards
  automatically. **(O)** Numerics that appear in comparisons / assignments
  become integer VARIABLES.

## 3. Action types (all must simulate)

| Type (file enum) | Glyph | Semantics |
|---|---|---|
| `continuous` | plain box | Active while its step is active. |
| `conditional` | box + condition line | Active while step active **and** extra condition true. |
| `set` | box + `↑` arrow | On step activation, latch variable ON (stays after step ends): `K1 := 1`. |
| `reset` | box + `↓` arrow | On step **deactivation**, latch variable OFF: `K1 := 0`. |
| stored-on-event | box + event | Write on activation when event edge present: `↑BG2` etc. |
| `delayed` | box + time annotation | Starts after delay; always ends with its step. |
| `limited` | box + time limit | Starts immediately, auto-ends after time even if step stays. |
| `pulse` | box + pulse symbol | Single pulse on step activation. |
Assignments support arithmetic: `K1 := K1 + 1`. **(D/O)**

## 4. Evolution rules the simulator must implement (IEC 60848)

1. **Initial situation**: initial step(s) active at start (double border).
2. **Transition firing**: a transition fires iff *all* upstream steps active
   **and** receptivity true → upstream step(s) deactivate, downstream step(s)
   activate **simultaneously**. Repeatedly evaluate until stable (zero-time
   chain reactions, e.g. `1` conditions).
3. **AND divergence**: one upstream activation activates *every* branch's first
   step. **AND convergence**: downstream fires only when *all* branch-final
   steps active.
4. **OR divergence**: exactly one branch proceeds; if ≥2 receptivities true at
   once ⇒ **conflict** (shown red; must be prevented by mutually exclusive
   conditions). OR convergence merges alternatives.
5. **Feedback/jumps**: ordinary edges targeting earlier steps (loop nodes are
   the visual shortcut).
6. **Enclosing steps**: activation propagates into the encapsulated partial
   GRAFCET (its own initial step, marked `*`); deactivation stops everything
   inside, including nested enclosures.
7. **Macro-steps**: activation enters expansion at `E<n>`; when `S<n>` done,
   macro completes and evolution continues downstream.
8. **Forced commands**: while the owning step is active, the target GRAFCET is
   frozen in the forced situation (`{}`, `{n}`, `{*}`, `{INIT}`), overriding its
   own evolution.
9. **Source/sink transitions**: one-shot start / terminal end of a sequence.

## 5. Timers & edges (simulator state)

- Per-step activation timestamp → implements `5s/X1` on-delays and
  delayed/limited actions.
- Per-variable previous value → `↑`/`↓` edge detection each tick.
- Off-delay `b1/3s`: latch true for 3 s after the falling edge.
- Tick loop: fixed-step (e.g. every 20–50 ms) + immediate re-evaluation on any
  input change; stop when stable (guard max iterations for `1`-loops).

## 6. Validation candidates (for "comprobar" — ours can exceed theirs)

- No initial step / multiple initial steps at top level.
- Transition without upstream step (unless source) or without downstream
  (unless sink); step without outgoing transition (dead end not via sink).
- Duplicate step numbers; enclosing step without box; macro without E/S;
  jump/loop marker without pair; forced command targeting unknown GRAFCET.
- OR-divergence branches whose receptivities are literally identical
  (likely conflict) — warning.
- Unreachable steps (no path from initial/source); steps never deactivated.
- Empty diagrams, disconnected components.

## 7. Rendering fidelity notes (for SVG export)

- Steps: square ~40 px module (grafcet.io uses a grid module; actions wider).
- Initial step: inner second border. Enclosing: two vertical strokes. Macro:
  two horizontal strokes. Forced command: double border box.
- Transition bar: thick horizontal stroke, condition text right-aligned,
  optional name left; source = open top, sink = open bottom.
- Action box: rectangle with small glyphs: `↑` (set), `↓` (reset), time
  annotation above-left for delayed/limited (e.g. `5s/X6` over the box),
  condition text for conditional/stored-on-event (`↑BG2 * ↑BG4`).
- OR = single line, AND = double line; feedback = line + filled triangle.
- Edges: orthogonal (right-angle) routing, arrowheads at targets.
