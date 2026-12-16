// Verify multi-window controls with REAL app windows via CDP:
//  1) window-actions buttons (new / close this / close others) present; close-others disabled at 1 window
//  2) opening a second window enables close-others
//  3) close-others (with confirmation) keeps the selected window, closes the other
//  4) close-this-window closes the clicked window and keeps the other
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9227;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-winctl-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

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

async function listPages() {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  return targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
}
async function pollPages(want, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let pages = [];
  while (Date.now() < deadline) {
    try { pages = await listPages(); } catch {}
    if (pages.length === want) return pages;
    await sleep(400);
  }
  return pages;
}
async function waitTitle(cdp) {
  for (let i = 0; i < 40; i++) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v) return v;
    await sleep(500);
  }
  return '';
}
const btnState = (cdp) =>
  cdp.evaluate(`[...document.querySelectorAll('.window-actions button')].map((b) => ({ label: b.getAttribute('aria-label'), disabled: b.disabled }))`);

try {
  // initial page
  let pages = await pollPages(1, 45000);
  if (!pages.length) throw new Error('CDP never came up');
  const id1 = pages[0].id;
  const w1 = await connect(pages[0].webSocketDebuggerUrl);
  await w1.send('Runtime.enable');
  await waitTitle(w1);
  await sleep(1000);

  let btns = await btnState(w1);
  console.log('buttons @1:', JSON.stringify(btns));
  check('three window-action buttons present', btns.length === 3, JSON.stringify(btns.map((b) => b.label)));
  check('close-others disabled with a single window', btns.length === 3 && btns[2].disabled === true);

  // open second window from window 1
  await w1.evaluate(`document.querySelectorAll('.window-actions button')[0]?.click()`);
  pages = await pollPages(2);
  check('new-window button opens a second window', pages.length === 2, `pages=${pages.map((p) => p.id).join(',')}`);
  const idOther = pages.map((p) => p.id).find((id) => id !== id1);

  // window 1 should now see count=2 -> close-others enabled
  let enabled = false;
  for (let i = 0; i < 12 && !enabled; i++) {
    btns = await btnState(w1).catch(() => []);
    enabled = btns.length === 3 && btns[2].disabled === false;
    if (!enabled) await sleep(400);
  }
  check('close-others enabled once 2 windows are open', enabled, JSON.stringify(btns));

  // second window boots fine
  const page2 = pages.find((p) => p.id === idOther);
  const w2 = await connect(page2.webSocketDebuggerUrl);
  const t2 = await waitTitle(w2);
  check('second window loaded the diagram', !!t2, t2);
  try { w2.ws.close(); } catch {}

  // close others from window 1 (confirmation modal -> confirm)
  await w1.evaluate(`document.querySelectorAll('.window-actions button')[2]?.click()`);
  await sleep(600);
  const modal = await w1.evaluate(`(() => {
    const d = document.querySelector('.confirm-dialog');
    if (!d) return null;
    const primary = d.querySelector('.btn.primary');
    return { text: d.textContent.slice(0, 120), confirmLabel: primary ? primary.textContent.trim() : '' };
  })()`);
  check('close-others asks for confirmation', !!modal && modal.confirmLabel.length > 0, JSON.stringify(modal));
  await w1.evaluate(`document.querySelector('.confirm-dialog .btn.primary')?.click()`);
  pages = await pollPages(1);
  check('close-others keeps the selected window only', pages.length === 1 && pages[0].id === id1, `remaining=${pages.map((p) => p.id).join(',')} want=${id1}`);
  const alive = await w1.evaluate(`!!document.querySelector('.title-input')`).catch(() => false);
  check('kept window still functional', alive === true);

  // open another window, then close THIS window from window 1
  await w1.evaluate(`document.querySelectorAll('.window-actions button')[0]?.click()`);
  pages = await pollPages(2);
  check('second window reopened', pages.length === 2);
  const id3 = pages.map((p) => p.id).find((id) => id !== id1);
  try {
    await w1.evaluate(`document.querySelectorAll('.window-actions button')[1]?.click()`);
  } catch { /* ws dies with the window: expected */ }
  pages = await pollPages(1);
  check('close-this-window closes only this window', pages.length === 1 && pages[0].id === id3, `remaining=${pages.map((p) => p.id).join(',')} want=${id3}`);

  try { w1.ws.close(); } catch {}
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
