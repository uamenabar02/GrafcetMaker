// Verify data-management features with REAL app input via CDP (unpackaged Electron):
//  1) single Ctrl+Z undoes a palette spawn (no redundant-history no-op step)
//  2) external on-disk edit -> save conflict banner -> "Keep my changes" force-saves
//  3) library delete moves the file to .grafcetmaker-trash; restore brings it back
//  4) Backup button writes a real ZIP (PK header, contains the diagram entry)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9228;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-datasafety-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

const SEEDED = join(library, 'conflict-test.grafcetio');
const userFixture = join(ROOT, 'test', 'AGILE TECH - ST8, EMPTY TOOL.grafcetio');
const fixture = JSON.parse(
  readFileSync(existsSync(userFixture) ? userFixture : join(ROOT, 'tests', 'fixtures', 'sample-basic.grafcetio'), 'utf8'),
);
fixture.meta = { ...(fixture.meta || {}), title: 'Conflict Test' };
writeFileSync(SEEDED, JSON.stringify(fixture, null, 2));
const N0 = fixture.nodes.length;

const child = spawn(ELECTRON, [ROOT, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], {
  env: { ...process.env, GRAFCETMAKER_USER_DATA_DIR: profile, GRAFCETMAKER_LIBRARY_DIR: library },
  stdio: 'ignore',
  windowsHide: false,
});

function connect(wsUrl) {
  return new Promise((resolveCdp, rejectCdp) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    ws.onopen = () => {
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      const evaluate = async (expression) => {
        const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (out.exceptionDetails) throw new Error(out.exceptionDetails.text || 'evaluate failed');
        return out.result?.value;
      };
      resolveCdp({ ws, send, evaluate });
    };
    ws.onerror = rejectCdp;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error))); else res(msg.result);
      }
    };
  });
}

const mouse = (cdp, type, x, y, extra = {}) =>
  cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
const key = (cdp, k, code, modifiers = 0) =>
  cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers })
    .then(() => cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers }));

async function pollFor(cdp, expression, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await cdp.evaluate(expression).catch(() => null);
    if (v) return v;
    await sleep(400);
  }
  return null;
}

try {
  let wsUrl = null;
  const deadline = Date.now() + 45000;
  while (!wsUrl && Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      wsUrl = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await sleep(500);
  }
  if (!wsUrl) throw new Error('CDP never came up');
  const cdp = await connect(wsUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  // wait for seeded diagram to be the open one
  const titleOk = await pollFor(cdp, `document.querySelector('.title-input')?.value === 'Conflict Test'`, 30000);
  check('seeded diagram opened with filename-derived title', !!titleOk);
  await sleep(1500);

  const wrap = await cdp.evaluate(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
  const nodeCount = () => cdp.evaluate(`document.querySelectorAll('.react-flow__node').length`);

  // --- 1) undo no-op fix ---
  await mouse(cdp, 'mouseMoved', wrap.left + 500, wrap.top + 300);
  await sleep(200);
  await key(cdp, '1', 'Digit1', 1); // Alt+1 spawn step at cursor
  await sleep(600);
  const afterSpawn = await nodeCount();
  check('Alt+1 spawns a step', afterSpawn === N0 + 1, `N0=${N0} now=${afterSpawn}`);
  await cdp.evaluate(`document.activeElement?.blur()`);
  await mouse(cdp, 'mousePressed', wrap.left + 60, wrap.top + 80, { buttons: 1 });
  await sleep(100);
  await mouse(cdp, 'mouseReleased', wrap.left + 60, wrap.top + 80, { buttons: 0 });
  await sleep(500);
  await key(cdp, 'z', 'KeyZ', 2); // Ctrl+Z once
  await sleep(600);
  const afterUndo = await nodeCount();
  check('single Ctrl+Z undoes the spawn (no no-op step)', afterUndo === N0, `now=${afterUndo} want=${N0}`);

  // --- 2) save conflict with external edit ---
  const external = JSON.parse(readFileSync(SEEDED, 'utf8'));
  external.meta = { ...(external.meta || {}), tags: ['EXTERNAL'] };
  writeFileSync(SEEDED, JSON.stringify(external, null, 2));
  const future = new Date(Date.now() + 3000);
  utimesSync(SEEDED, future, future);
  await mouse(cdp, 'mouseMoved', wrap.left + 560, wrap.top + 340);
  await sleep(200);
  await key(cdp, '1', 'Digit1', 1); // edit -> autosave -> conflict expected
  const banner = await pollFor(cdp, `document.querySelector('.conflict-banner')?.textContent || ''`, 12000);
  check('conflict banner appears after external edit + autosave', !!banner && /cambi|cambi.*disco|changed/i.test(banner), String(banner).slice(0, 120));
  await cdp.evaluate(`[...document.querySelectorAll('.conflict-banner button')].find((b) => b.textContent.includes('Mantener') || b.textContent.toLowerCase().includes('keep'))?.click()`);
  const bannerGone = await pollFor(cdp, `!document.querySelector('.conflict-banner')`, 12000);
  check('Keep my changes clears the banner', !!bannerGone);
  await sleep(800);
  const diskNow = JSON.parse(readFileSync(SEEDED, 'utf8'));
  check('force-save wrote my version to disk', diskNow.nodes.length === N0 + 1, `diskNodes=${diskNow.nodes.length} want=${N0 + 1}`);

  // --- 3) trash + restore ---
  await cdp.evaluate(`document.querySelector('.brand')?.click()`);
  await sleep(2500);
  const clickedDelete = await cdp.evaluate(`(() => {
    const card = [...document.querySelectorAll('.lib-card')].find((c) => c.textContent.includes('Conflict Test'));
    if (!card) return 'no-card';
    const btn = [...card.querySelectorAll('.lib-actions button')].find((b) => (b.getAttribute('title') || '').includes('liminar'));
    if (!btn) return 'no-delete-btn';
    btn.click();
    return 'clicked';
  })()`);
  await sleep(700);
  await cdp.evaluate(`(() => {
    const card = [...document.querySelectorAll('.lib-card')].find((c) => c.textContent.includes('Conflict Test'));
    card?.querySelector('.lib-actions .btn.danger')?.click();
  })()`);
  await sleep(1800);
  const inTrash = join(library, '.grafcetmaker-trash', 'conflict-test.grafcetio');
  check('delete moves file to trash (not permanent)',
    !existsSync(SEEDED) && existsSync(inTrash),
    `root=${existsSync(SEEDED)} trash=${existsSync(inTrash)}`);

  await cdp.evaluate(`[...document.querySelectorAll('.library-toolbar button')].find((b) => (b.getAttribute('title') || '') === 'Papelera' || (b.getAttribute('title') || '') === 'Trash')?.click()`);
  await sleep(900);
  const trashListed = await cdp.evaluate(`[...document.querySelectorAll('.trash-row')].some((r) => r.textContent.includes('conflict-test'))`);
  check('trash view lists the deleted file', trashListed === true);
  await cdp.evaluate(`[...document.querySelectorAll('.trash-row button')].find((b) => b.textContent.includes('Restaurar') || b.textContent.toLowerCase().includes('restore'))?.click()`);
  await sleep(1800);
  check('restore brings the file back to the library', existsSync(SEEDED) && !existsSync(inTrash));

  // --- 4) backup ZIP ---
  await cdp.evaluate(`[...document.querySelectorAll('.library-toolbar button')].find((b) => (b.getAttribute('title') || '').includes('Copia') || (b.getAttribute('title') || '').toLowerCase().includes('backup'))?.click()`);
  await sleep(2000);
  const zips = readdirSync(library).filter((f) => f.endsWith('.zip'));
  let zipOk = false;
  let zipDetail = zips.join(',');
  if (zips.length) {
    const bytes = readFileSync(join(library, zips[0]));
    zipOk = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes.toString('utf8').includes('conflict-test.grafcetio');
    zipDetail += ` sig=${bytes[0].toString(16)}${bytes[1].toString(16)}`;
  }
  check('backup button writes a ZIP containing the diagram', zipOk, zipDetail);

  try { cdp.ws.close(); } catch {}
} catch (e) {
  console.error('FAIL:', e?.message || e);
  check('script completed', false, String(e?.message || e));
} finally {
  try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await sleep(800);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
