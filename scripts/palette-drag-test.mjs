// Verify palette drag-to-place (ghost preview -> drop) and PLC CSV import
// with REAL CDP mouse input against the unpackaged Electron app (dist build).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9225;
const CSV = join(ROOT, 'scripts', 'plc-sample.csv');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-palette-'));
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

const mouse = (cdp, type, x, y, extra = {}) =>
  cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });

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
  await cdp.send('DOM.enable');

  for (let i = 0; i < 40; i++) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v) break;
    await sleep(500);
  }
  await sleep(1500);

  const nodeCount = () => cdp.evaluate(`document.querySelectorAll('.react-flow__node').length`);
  const before = await nodeCount();
  console.log('nodes before:', before);

  const paletteBtn = await cdp.evaluate(`(() => {
    const b = document.querySelector('.palette-btn');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  check('palette button present', !!paletteBtn, JSON.stringify(paletteBtn));
  const wrap = await cdp.evaluate(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);

  // --- Drag palette step onto canvas ---
  const tx = wrap.left + 520, ty = wrap.top + 320;
  await mouse(cdp, 'mousePressed', paletteBtn.x, paletteBtn.y, { buttons: 1 });
  await sleep(150);
  for (let i = 1; i <= 5; i++) {
    await mouse(cdp, 'mouseMoved', paletteBtn.x + ((tx - paletteBtn.x) * i) / 5, paletteBtn.y + ((ty - paletteBtn.y) * i) / 5, { buttons: 1 });
    await sleep(120);
  }
  const during = await cdp.evaluate(`({
    nodes: document.querySelectorAll('.react-flow__node').length,
    ghost: !!document.querySelector('.react-flow__node[style*="opacity: 0.55"]'),
    ghostRectVisible: (() => { const g = document.querySelector('.react-flow__node[style*="opacity: 0.55"]'); if (!g) return false; const r = g.getBoundingClientRect(); return r.width > 0 && r.left >= ${Math.round(wrap.left)} - 200; })(),
  })`);
  check('ghost preview visible during drag', during.ghost && during.nodes === before + 1, JSON.stringify(during));
  await mouse(cdp, 'mouseReleased', tx, ty, { buttons: 0 });
  await sleep(800);
  const afterDrag = await cdp.evaluate(`({
    nodes: document.querySelectorAll('.react-flow__node').length,
    selected: document.querySelectorAll('.react-flow__node.selected').length,
    ghostLeft: !!document.querySelector('.react-flow__node[style*="opacity: 0.55"]'),
    ghostId: !!document.querySelector('[data-id="__ghost__"]'),
  })`);
  check('node placed at drop point, selected, ghost gone', afterDrag.nodes === before + 1 && afterDrag.selected >= 1 && !afterDrag.ghostLeft && !afterDrag.ghostId, JSON.stringify(afterDrag));

  // --- Plain click still click-to-places ---
  const btn2 = await cdp.evaluate(`(() => { const b = document.querySelectorAll('.palette-btn')[1]; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouse(cdp, 'mousePressed', btn2.x, btn2.y, { buttons: 1 });
  await sleep(120);
  await mouse(cdp, 'mouseReleased', btn2.x, btn2.y, { buttons: 0 });
  await sleep(800);
  const afterClick = await nodeCount();
  check('plain palette click still places a node', afterClick === before + 2, `before=${before} after=${afterClick}`);

  // --- Undo twice: ghost must not be resurrected from history ---
  // Click a far empty corner (top-left) to blur the auto-focused editor input
  // without starting a node drag (which would push its own history entry).
  await mouse(cdp, 'mousePressed', wrap.left + 60, wrap.top + 80, { buttons: 1 });
  await sleep(100);
  await mouse(cdp, 'mouseReleased', wrap.left + 60, wrap.top + 80, { buttons: 0 });
  await cdp.evaluate(`document.activeElement?.blur()`);
  await sleep(400);
  async function ctrlZ() {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 2 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', modifiers: 2 });
    await sleep(500);
  }
  // Note: closing the auto-focused editor pushes a redundant snapshot of the
  // current state (pre-existing for click-to-place), so the first Ctrl+Z may
  // be a visual no-op. Invariant under test: repeated undo returns to the
  // pre-drag count and the ghost never reappears as a node.
  const undoTrail = [];
  let finalState = null;
  for (let i = 0; i < 5; i++) {
    await ctrlZ();
    finalState = await cdp.evaluate(`({
      nodes: document.querySelectorAll('.react-flow__node').length,
      ghostId: !!document.querySelector('[data-id="__ghost__"]'),
    })`);
    undoTrail.push(finalState.nodes);
    if (finalState.nodes === before) break;
  }
  const monotonic = undoTrail.every((v, i) => i === 0 || v <= undoTrail[i - 1]);
  check(
    'undo restores pre-drag state, no ghost resurrection',
    finalState.nodes === before && !finalState.ghostId && monotonic,
    `trail=${undoTrail.join('->')} before=${before}`,
  );

  // --- CSV import into I/O symbols ---
  await cdp.evaluate(`(() => {
    const ov = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '⋯' || (b.textContent || '').includes('⋯'));
    ov?.click();
    return !!ov;
  })()`);
  await sleep(600);
  const ioClicked = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent !== null && /I\\/O/.test(x.textContent || '') && /(mbol|ímbol)/i.test(x.textContent || ''));
    if (b) { b.click(); return b.textContent.trim(); }
    return '';
  })()`);
  console.log('I/O button clicked:', ioClicked);
  await sleep(800);
  const dialogOpen = await cdp.evaluate(`!!document.querySelector('input[type="file"][accept*="csv"]')`);
  check('symbols dialog opened with CSV file input', dialogOpen);
  const doc = await cdp.send('DOM.getDocument', { depth: -1 });
  const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type="file"][accept*="csv"]' });
  await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [CSV] });
  await sleep(1500);
  const csvResult = await cdp.evaluate(`({
    rows: document.querySelectorAll('.dialog tbody tr').length,
    values: [...document.querySelectorAll('.dialog tbody input')].map((i) => i.value),
    msg: [...document.querySelectorAll('.dialog p')].map((p) => p.textContent).find((t) => t.includes('plc-sample')) || '',
  })`);
  check(
    'Siemens CSV imported 3 symbols',
    csvResult.rows >= 3 &&
      csvResult.values.includes('Start_Pushbutton') &&
      csvResult.values.includes('Motor_Output') &&
      csvResult.values.includes('%MW10') &&
      csvResult.msg.includes('plc-sample.csv'),
    JSON.stringify(csvResult),
  );
  console.log('values:', csvResult.values.join(' | '));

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
