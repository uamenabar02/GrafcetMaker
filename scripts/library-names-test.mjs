// Verify library titles follow on-disk filenames:
//  1) file without meta.title shows its filename, not a random generated name
//  2) pretty meta.title is kept when slug-equal to the filename
//  3) renaming a file externally while the app runs appears on next Library open
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9226;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-libnames-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

// Seed: (a) no meta.title at all, pretty filename with spaces/comma;
//       (b) meta.title "My Diagram" in slugified file my-diagram.grafcetio
const userFixture = join(ROOT, 'test', 'SAMPLE STATION - ST8, EMPTY TOOL.grafcetio');
const fixture = JSON.parse(
  readFileSync(existsSync(userFixture) ? userFixture : join(ROOT, 'tests', 'fixtures', 'sample-basic.grafcetio'), 'utf8'),
);
const noTitle = JSON.parse(JSON.stringify(fixture));
if (noTitle.meta) delete noTitle.meta.title;
writeFileSync(join(library, 'SAMPLE STATION - ST8, EMPTY TOOL.grafcetio'), JSON.stringify(noTitle, null, 2));
const pretty = JSON.parse(JSON.stringify(fixture));
pretty.meta = { ...(pretty.meta || {}), title: 'My Diagram' };
writeFileSync(join(library, 'my-diagram.grafcetio'), JSON.stringify(pretty, null, 2));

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

  for (let i = 0; i < 40; i++) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v) break;
    await sleep(500);
  }
  await sleep(1500);

  const openLibrary = async () => {
    await cdp.evaluate(`document.querySelector('.brand')?.click()`);
    await sleep(2500);
    return cdp.evaluate(
      `[...document.querySelectorAll('.lib-title')].map((e) => e.textContent.replace('✎','').replace('📌','').trim())`,
    );
  };

  const titles1 = await openLibrary();
  console.log('titles @1:', titles1.join(' | '));
  const randomRe = /^[a-z]+-[a-z]+-[0-9a-f]{4}$/;
  check('title-less file shows its filename', titles1.includes('SAMPLE STATION - ST8, EMPTY TOOL'));
  check('pretty meta title kept when slug-equal', titles1.includes('My Diagram'));
  check('no random generated names', !titles1.some((t) => randomRe.test(t)), titles1.join(', '));

  // External rename while app is running, then reopen Library (rescan).
  renameSync(join(library, 'SAMPLE STATION - ST8, EMPTY TOOL.grafcetio'), join(library, 'SAMPLE STATION - ST8, RENAMED TOOL.grafcetio'));
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await sleep(500);
  const titles2 = await openLibrary();
  console.log('titles @2:', titles2.join(' | '));
  check('external rename reflected without restart', titles2.includes('SAMPLE STATION - ST8, RENAMED TOOL') && !titles2.includes('SAMPLE STATION - ST8, EMPTY TOOL'));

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
