# 06 — Decisions needed from you + what the screen recording should show

## Decisions (answer these and Phase 0 can start)

> **DECIDED (2026-12-14):**
> - **Q1 Platform/storage → Desktop app, diagrams as files on disk** (Tauri
>   preferred over Electron for size; repository pattern in doc 04 still applies).
> - **Q2 Simulator → OUT OF SCOPE** (user, 2026-12-14: "I will not simulate,
>   I am not interested in that section"). MVP = editor + library + export.
>   Simulator analysis in docs 01/02 is retained as reference only.
> - **IA features → OUT OF SCOPE** (user, same message: "Neither in the IA
>   features"). No AI panel/prompt workflow will be built.
> - **Q3 UI language → Spanish + English switchable** (i18n from day one).
> - **Q4 Recording → pending** (agent cannot start a desktop recording; see
>   `research/recordings/README.md` for the two workable alternatives).

### Q1 — Platform & "unlimited storage" implementation ⭐ most important
Options in doc 04 §5. In short:
- **A. Desktop app** (Tauri/Electron): diagrams are real files in folders you
  pick — unlimited = your disk. Best fit for "my automation projects", works
  offline, no browser quota. Slightly heavier app.
- **B. Web app in browser** (like grafcet.io): open a local page/app, storage
  in browser (IndexedDB). Very large practical capacity, zero install, but
  technically quota-limited and tied to one browser profile.
- **C. Web app + folder access** (Chrome/Edge): browser UI, files on disk —
  unlimited, plain files, but Chromium-only.
- **Recommended by me: B now with C/A-ready architecture** (repository pattern),
  or straight to A if you want files-on-disk certainty day one.

### Q2 — Simulator in the MVP, or editor+export first?
grafcet.io bundles Draw+Simulate. Phase 1 (editor/library/export) already
satisfies your stated ask; simulator is Phase 2 (+4–6 d). You said "follow
how grafcet.io works" — do you want simulation in v1?

### Q3 — UI language
grafcet.io analysed in Spanish (its German original). Our app: Spanish UI,
English UI, or both switchable (ES/EN toggle — small extra cost with i18n).

### Q4 — Anything to deliberately do differently from grafcet.io?
E.g. folders vs tags in the library; print title-block fields you actually
use (company, project ref, revision…); default grid module/step sizes.

## Screen recording checklist (you offered: record yourself showing your workflow)

A 20–30 min capture of *you* using grafcet.io would close these gaps —
no need to cover all; whatever you naturally do:

1. Drawing a real sequence: placing steps/transitions/actions, connecting
   (handle drags, auto-connect when pushing nodes together), quick-add
   ghost element, Alt+number spawning. **(main value)**
2. Editing a transition condition with `↑`, delays `5s/X1`, comparisons —
   and the syntax hint chip behaviour.
3. "Ordenar automáticamente" on a messy diagram; then break something
   (delete an initial step, duplicate branches) and run "comprobar" to
   capture real validation messages. **(only way to learn their rules)**
4. Simulate a few steps: Pulsador vs Interruptor feel, "Saltar a", force a
   red conflict once.
5. Export PNG + PDF (note your usual scale/paper/title-block choices).
6. The IA panel: click *Copiar prompt* and paste it into a text file —
   we want that template (it's the core of their AI feature).
7. Skim: new blank diagram defaults, the bottom-left [+] palette button,
   Explorar gallery, Etiquetas stickers, Ajustes toggles.

## Assumptions made so far (tell me if wrong)

- Personal (single-user) tool for your own automation projects — no accounts.
- `.grafcetio` compatibility wanted (open/share with grafcet.io files).
- Exports must have **no watermark** and include a title block option.
- "Follow grafcet.io" = same workflow/symbols/shortcuts, IEC 60848 fidelity.
- This analysis pack in `GrafcetMaker/docs/` uses English (your message
  language); app UI language per Q3.
