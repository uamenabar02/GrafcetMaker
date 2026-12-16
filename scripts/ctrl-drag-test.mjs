// Reproduce Ctrl+drag rubber-band with REAL CDP mouse input on the packaged app.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const EXE = process.env.GRAFCETMAKER_EXE || join(ROOT, 'release', 'win-unpacked', 'GrafcetMaker.exe');
const PORT = 9224;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(EXE)) { console.error('exe not found:', EXE); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-ctrldrag-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

const child = spawn(EXE, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], {
  env: { ...process.env, GRAFCETMAKER_USER_DATA_DIR: profile, GRAFCETMAKER_LIBRARY_DIR: library },
  stdio: 'ignore',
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
  // poll CDP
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

  // wait for app loaded
  for (let i = 0; i < 40; i++) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v) break;
    await sleep(500);
  }
  const wrap = await cdp.evaluate(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return {left:r.left, top:r.top, width:r.width, height:r.height}; })()`);
  console.log('wrap rect:', JSON.stringify(wrap));
  const locked = await cdp.evaluate(`localStorage.getItem('gm.locked')`);
  console.log('gm.locked stored:', locked);

  async function dragWithModifiers(modifiers, label) {
    const x1 = wrap.left + 260, y1 = wrap.top + 160;
    const x2 = wrap.left + 760, y2 = wrap.top + 520;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1, modifiers });
    await sleep(150);
    for (let i = 1; i <= 5; i++) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / 5, y: y1 + ((y2 - y1) * i) / 5, button: 'left', buttons: 1, modifiers });
      await sleep(120);
    }
    const during = await cdp.evaluate(`({ rect: !!document.querySelector('.sel-rect'), vp: document.querySelector('.react-flow__viewport')?.style?.transform || '' })`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1, modifiers });
    await sleep(700);
    const after = await cdp.evaluate(`({ selected: document.querySelectorAll('.react-flow__node.selected').length, vp: document.querySelector('.react-flow__viewport')?.style?.transform || '' })`);
    console.log(`${label}: during=${JSON.stringify(during)} after=${JSON.stringify(after)}`);
    return { during, after };
  }

  const ctrl = await dragWithModifiers(2, 'Ctrl+drag (modifiers=2)');
  const shift = await dragWithModifiers(8, 'Shift+drag (modifiers=8)');
  const plain = await dragWithModifiers(0, 'Plain drag (modifiers=0)');

  console.log('\nSUMMARY ctrl:', JSON.stringify(ctrl));
  console.log('SUMMARY shift:', JSON.stringify(shift));
  console.log('SUMMARY plain:', JSON.stringify(plain));
  try { cdp.ws.close(); } catch {}
} catch (e) {
  console.error('FAIL:', e?.message || e);
} finally {
  try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await sleep(800);
}
