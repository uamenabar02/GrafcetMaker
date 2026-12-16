# GrafcetMaker — agent instructions (root pointer)

Canonical full instructions: [`agent-instructions/AGENTS.md`](agent-instructions/AGENTS.md)
Read that file before packaging or delivering any app update.

## RULE #1 — DESKTOP SHORTCUT (COMPULSORY, EVERY APP UPDATE)

Every time the app is updated and packaged, in the **same turn**:

1. `npm run build` + `npm test` pass; verify behaviour live (CDP scripts in `scripts\`).
2. Package: app closed → `npx electron-builder --win --x64 --dir` into `release\win-unpacked\`.
   App running → staging folder (`--config.directories.output=release<N>`), never kill the user's instance.
3. `node scripts\desktop-smoke.mjs` on that exact exe — must be 5/5.
4. **Recreate the shortcut:**
   `python scripts\make-shortcut.py` (defaults to the `release\` exe; pass a staging exe path explicitly when needed)
   (staging builds: pass that exe path instead).
5. **Verify by read-back and print evidence** — target, `Exists: True`, and
   fresh timestamps for exe + `app.asar` + `.lnk` (snippet in the canonical
   file). Never claim the shortcut is updated without this read-back.
6. Tell the user the verified target path, and to close any old instance
   completely before relaunching (single-instance lock hides new builds).

Shortcut: `%USERPROFILE%\Desktop\GrafcetMaker.lnk` → canonical target
`<project>\release\win-unpacked\GrafcetMaker.exe`, icon `build\icon.ico,0`.
Consolidate staging builds into `release\` when the app is closed and delete
staging folders. Full procedure, project map, invariants and machine
guardrails: [`agent-instructions/AGENTS.md`](agent-instructions/AGENTS.md).

## Rule #2 — GitHub pushes only on request

This project is published at https://github.com/uamenabar02/GrafcetMaker.
**Never push to the public GitHub repo (and never publish a GitHub release)
unless the user explicitly asks for it in that conversation.** Committing
locally is fine; pushing/releasing is not. Local commits ahead of origin are
expected between publication requests.
