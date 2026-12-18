# GrafcetMaker — agent instructions (canonical)

Repository root: the folder containing `agent-instructions/` (run all commands from there).
A short pointer copy lives at the project root (`AGENTS.md`) so agents load
the compulsory rule automatically. This folder is the canonical full text.

---

## RULE #1 — DESKTOP SHORTCUT (COMPULSORY, EVERY APP UPDATE)

**Every time the app is updated (any code change that gets packaged), the
desktop shortcut MUST be updated and verified in the same turn. No exceptions.
Never finish a turn with a stale shortcut or a staging build the shortcut
does not point at.**

Why this keeps biting: the app has a single-instance lock. If an old instance
is running, launching the shortcut merely focuses the old build, so the user
sees old behaviour and (rightly) reports the fix "doesn't work". Agents must
not rely on the shortcut path being unchanged by coincidence.

### Mandatory packaging sequence

1. **Check if the app is running** and where the shortcut currently points:
   `Get-Process GrafcetMaker` (note each `Path`) and read the shortcut target
   (read-back snippet below).
2. **Build and test first:** `npm run build` + `npm test` must pass before
   packaging. Then run a behaviour verification appropriate to the change
   (see `scripts\*-test.mjs` below) — synthetic-only checks are not enough
   for input behaviour; use real CDP mouse/key input.
3. **Package:**
   - App **closed** → build into the permanent folder:
     `npx electron-builder --win --x64 --dir` → `release\win-unpacked\GrafcetMaker.exe`
     (full NSIS/portable installers only on explicit request: `npm run dist:win`).
   - App **running** (never kill the user's instance without need) → build a
     staging folder and repoint the shortcut to it, e.g.
     `npx electron-builder --win --x64 --dir --config.directories.output=release<N>`.
     Tell the user to close the app completely and relaunch the shortcut.
     When the app is later closed, consolidate into `release\`, repoint the
     shortcut, and delete the staging folders (`release2\`, `release3\`, …).
4. **Smoke-test the packaged exe:** `node scripts\desktop-smoke.mjs`
   (set `GRAFCETMAKER_EXE` when testing a staging build). Must be 5/5.
5. **Recreate the desktop shortcut** (even if the target path is unchanged —
   this is the step that kept being forgotten):
   ```
   python scripts\make-shortcut.py
   ```
   (Argument = the exe just built. `scripts\make-shortcut.py` sets target,
   working directory = exe folder, icon = `build\icon.ico,0`.)
6. **Verify by read-back — mandatory evidence, same turn.** Never claim
   "shortcut updated" without printing all of: target, working dir, icon,
   target-exists, and fresh timestamps:
   ```powershell
   python -c "import win32com.client, os; s=win32com.client.Dispatch('WScript.Shell').CreateShortcut(os.path.expanduser('~/Desktop/GrafcetMaker.lnk')); print('Target:', s.TargetPath); print('WorkDir:', s.WorkingDirectory); print('Icon:', s.IconLocation); print('Exists:', os.path.exists(s.TargetPath))"
   Get-Item release\win-unpacked\GrafcetMaker.exe, release\win-unpacked\resources\app.asar, "$env:USERPROFILE\Desktop\GrafcetMaker.lnk" | Select-Object FullName, LastWriteTime
   ```
   Required: `Exists: True`; exe and `app.asar` timestamps from the build in
   step 3; shortcut `.lnk` timestamp newer than the exe. Also confirm with
   glob `release*/win-unpacked/GrafcetMaker.exe` that only the intended
   build folder(s) the shortcut targets exist (delete stray staging).
7. **Tell the user explicitly:** new build packaged + shortcut verified
   (quote target path), and if an old instance was running: "close
   GrafcetMaker completely, then launch the desktop shortcut".

### Shortcut facts

- Shortcut: `%USERPROFILE%\Desktop\GrafcetMaker.lnk`
- Canonical target: `<project>\release\win-unpacked\GrafcetMaker.exe`
- Icon: `<project>\build\icon.ico,0`
- The exe is unsigned (`signAndEditExecutable: false`) — expected; do not
  add signing or paid certificates.

---

## Rule #2 — GitHub pushes only on request

This project is published at https://github.com/uamenabar02/GrafcetMaker
(public, sole contributor = the account owner). **Never push to the public
GitHub repo and never publish a GitHub release unless the user explicitly
asks for it in that conversation.** Local commits ahead of `origin` between
publication requests are expected and fine. When asked to publish: run the
Rule #1 packaging sequence, commit, tag `v<package.json version>`, push, and
create the release with stable-named assets (`GrafcetMaker-Setup.exe`,
`GrafcetMaker-Portable.exe`) so `releases/latest/download/...` always
resolves to the newest build.

## Project map

- `src\App.tsx` — shell: header, tabs, canvas handlers, dialogs wiring, shortcuts.
- `src\editor\` — `nodes.tsx` (symbols/handles), `NodeEditor.tsx`,
  `EdgeEditor.tsx`, `Symbols.tsx` (I/O table + Ctrl+Space picker), `LibraryDialog.tsx`, export/batch/history dialogs.
- `src\domain\model.ts` — `.grafcetio` model, `sanitizeImport`/`cleanFile`, sizing, symbols (`meta.symbols`).
- `src\domain\validate.ts` — diagnosis rules + tidy layout.
- `src\domain\csvImport.ts` — PLC tag CSV import (Siemens/Beckhoff/Omron/Schneider).
- `src\domain\i18n.ts` — ES/EN dictionaries. **Adding a UI string = add the key to BOTH dicts** (`DictKey` derives from `es`).
- `src\export\exporters.ts` — PNG/SVG/PDF (vector + multipage).
- `src\storage\repository.ts` — Electron folder repo (primary), browser folder repo, localStorage fallback.
- `electron\main.cjs` + `electron\preload.cjs` — windows, single-instance, filesystem IPC, close-window/close-others IPC, file association.
- `test\` — user `.grafcetio` fixtures (may change between sessions; never hard-code counts in tests — locate by pattern).
- `tests\` — Vitest suites (`npm test`).
- `scripts\` — `desktop-smoke.mjs`, `ctrl-drag-test.mjs`, `palette-drag-test.mjs`,
  `library-names-test.mjs`, `window-controls-test.mjs`, `make-shortcut.py`, `make-icon.py`, `plc-sample.csv`.

## Invariants not to break

- Storage: diagrams are real `.grafcetio` files in the user's folder
  (unlimited). Internal title lives in `meta.title`; **the filename on disk
  is the source of truth when it disagrees with a stored title**, and files
  without a title must derive it from the filename — `sanitizeImport` must
  never invent/randomise titles.
- The transient palette-drag ghost (`__ghost__`) must never enter undo
  snapshots or saved files (filters exist in `snapshot()` and `fileFromRF`).
- Library rescans the folder on every open (`openLibrary` → `refreshRecords`).
- Saves are mtime-checked: records carry the on-disk `mtime` they were loaded
  with; `save()` throws `SaveConflictError` (`GM_CONFLICT`) if the file
  changed since — the app shows a reload / keep-mine / save-as banner and
  pauses autosave until resolved. Failure to thread `mtime` through
  `openRecord`/`saveNow`/`createNewDiagram` silently disables this.
- Deletes are soft: `remove()` moves files to `.grafcetmaker-trash\`
  (restorable/purgeable from the Library trash view); only save()-internal
  renames hard-delete the replaced file.
- Library dates use the real file mtime (`updatedAt`), not internal timestamps.
- PLC IO-table interchange: per-brand format sets in `PLC_FORMATS` (`csvExport.ts`) — Siemens XLSX/SDF/XML, Beckhoff CSV/XML, Omron CSV, Schneider CSV/XML. Import accepts the selected format only (picker `accept` restricted); parsers: CSV/SDF text (`csvImport.ts`), Siemens `.xlsx` (`xlsx.ts`), Simatic-ML + generic Variable XML (`siemens.ts`). XLSX writer mirrors a real TIA export part-by-part; SDF/XML/brand-XML writers are best-effort layouts — internet verification was unavailable (search quota/bot blocks), so ask the user for IDE-generated samples per brand and diff-adjust if their IDE rejects ours.
- Title header input is draft-only while typing; commits on Enter/blur.
- Export must stay watermark-free; native format stays grafcet.io-compatible JSON v1.0 with GrafcetMaker extensions under `meta`.
- UI copy in both ES and EN; header collapses responsively (icons ≤1180px, overflow menu ≤840px) — don't break narrow widths.

## Verification scripts (CDP, isolated temp profiles)

Run the one matching the change; all spawn their own isolated Electron
instance (never the user's real profile):

- `node scripts\desktop-smoke.mjs` — packaged build: boot, file write, second window, CLI `.grafcetio` open. (5/5)
- `node scripts\ctrl-drag-test.mjs` — Ctrl+drag rubber-band with real mouse input.
- `node scripts\palette-drag-test.mjs` — palette drag ghost preview/drop, click-place, undo, CSV import.
- `node scripts\library-names-test.mjs` — filename-derived titles, external rename rescan.
- `node scripts\window-controls-test.mjs` — new/close/close-others window buttons.
- `node scripts\data-safety-test.mjs` — undo no-op fix, on-disk save-conflict banner, trash/restore, backup ZIP.
- `node scripts\continuations-test.mjs` — grafcet.io-style hover preset continuations (per-type creation + rendered edges).
- `node scripts\plc-ready-test.mjs` — PLC symbol consistency warnings, symbol address table (no usage-count badges), vendor CSV export.
- `node scripts\structured-test.mjs` — structured Symbol/State sections for transitions & actions (collapse, row editing, generated text/save, simulator evaluation, save indicator vs I/O dock).
- `node scripts\action-live-test.mjs` — structured Action rows drive live symbol values in simulation according to the action type (continuous, pulse) while manual edits still override.
- `node scripts\xlsx-import-test.mjs` — Siemens TIA .xlsx IO-table import/export (set `GM_PLCTAGS_XLSX` to also verify a real tag export).
- `node scripts\insert-edge-test.mjs` — mid-edge hover "+" insertion (pair insertion + downstream ripple + single undo).
- `node scripts\simulation-test.mjs` — simulator live test: enter/exit simulation, editing lock, input-table live controls, action-driven live values + manual override, stepping evolution, action highlighting.

## Machine guardrails (Bitdefender — global, always applies)

Full playbook: `%USERPROFILE%\.config\opencode\bitdefender-guard\PLAYBOOK.md`

- Never stop/disable/bypass the antivirus or add exclusions — ask user/IT.
- Never launch `EXCEL.EXE`/`WINWORD.EXE` from a shell (they hang here).
- Never use `Add-Type` (dynamic C#), P/Invoke, `-EncodedCommand`, `FromBase64String`, `Invoke-Expression`, `DownloadString`, `-ExecutionPolicy Bypass` in shell commands or generated scripts — ATC blocks PowerShell and can force a reboot.
- Do not write to `C:\Windows`, `C:\Program Files`, or HKLM.
- If a command hangs silently, stop and report — do not retry variations.
- Do not kill the user's running GrafcetMaker instance to force a rebuild; use the staging procedure in Rule #1.

## Delivery checklist (every update)

- [ ] `npm run build` + `npm test` pass (quote counts).
- [ ] Behaviour verified live (CDP script named, result quoted).
- [ ] Packaged exe built; `desktop-smoke` 5/5 on that exact exe.
- [ ] Shortcut recreated via `scripts\make-shortcut.py` + read-back verified
      (target / exists / timestamps printed) — **Rule #1, compulsory**.
- [ ] User told to relaunch (and close any old instance first, if one was running).
