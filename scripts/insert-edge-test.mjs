// Verify mid-edge insertion (grafcet.io-style hover "+") with REAL mouse input:
//  1) hover edge Step->Transition shows the insert button; click inserts
//     Transition+Step pair (nodes+2, edges+2 net) and ripples downstream down
//  2) one Ctrl+Z undoes the whole insertion
//  3) inserting on a Step->Action edge adds a chained action and ripples right
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9232;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-insert-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

writeFileSync(
  join(library, 'insert-test.grafcetio'),
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 5,
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 200, y: 80 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 't1', type: 'transition', position: { x: 200, y: 140 }, data: { label: 'Start_PB', comment: '' }, width: 84, height: 90 },
        { id: 's1', type: 'step', position: { x: 200, y: 230 }, data: { label: '10' }, width: 60, height: 60 },
        { id: 'a1', type: 'action', position: { x: 330, y: 200 }, data: { label: 'Motor_Out', actionType: 'continuous', time: '', condition: '' }, width: 220, height: 120 },
      ],
      edges: [
        { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e2', source: 't1', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e3', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
      ],
      meta: { title: 'Insert Test', tags: [] },
    },
    null,
    2,
  ),
);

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

  let title = '';
  for (let i = 0; i < 40; i++) {
    title = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (title === 'Insert Test') break;
    await sleep(500);
  }
  check('seeded diagram opened', title === 'Insert Test', title);
  await sleep(1500);

  const mouse = (type, x, y, extra = {}) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const clickAt = async (x, y) => {
    await mouse('mouseMoved', x, y);
    await sleep(250);
    await mouse('mousePressed', x, y, { buttons: 1 });
    await sleep(120);
    await mouse('mouseReleased', x, y, { buttons: 0 });
    await sleep(900);
  };
  const counts = () =>
    cdp.evaluate(`({
      nodes: document.querySelectorAll('.react-flow__node').length,
      edges: document.querySelectorAll('.react-flow__edge').length,
      steps: document.querySelectorAll('.gm-step').length,
      transitions: document.querySelectorAll('.gm-transition').length,
      actions: document.querySelectorAll('.gm-action').length,
    })`);
  const insertBtnRect = (idx) =>
    cdp.evaluate(`(() => {
      const b = document.querySelectorAll('.gm-edge-insert')[${idx}];
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  const nodeTop = (kindCls, labelIncludes) =>
    cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('.react-flow__node')].find((n) => n.querySelector('${kindCls}') && n.textContent.includes('${labelIncludes}'));
      return el ? el.getBoundingClientRect().top : null;
    })()`);

  // wait until ReactFlow has measured handles and rendered edges (can lag under load)
  for (let i = 0; i < 50; i++) {
    const n = await cdp.evaluate(`document.querySelectorAll('.react-flow__edge').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(400);
  }
  const c0 = await counts();
  console.log('initial:', JSON.stringify(c0));

  // --- 1) hover + click on Step->Transition edge ---
  const tTopBefore = await nodeTop('.gm-transition', 'Start_PB');
  const b0 = await insertBtnRect(0);
  check('insert button exists on first edge', !!b0, JSON.stringify(b0));
  const clickInsertBtn = async (b, wirePt) => {
    await mouse('mouseMoved', wirePt.x, wirePt.y);
    await sleep(400);
    for (let i = 1; i <= 4; i++) {
      await mouse('mouseMoved', wirePt.x + ((b.x - wirePt.x) * i) / 4, wirePt.y + ((b.y - wirePt.y) * i) / 4);
      await sleep(60);
    }
    await sleep(250);
    await mouse('mousePressed', b.x, b.y, { buttons: 1 });
    await sleep(120);
    await mouse('mouseReleased', b.x, b.y, { buttons: 0 });
    await sleep(900);
  };
  if (b0) {
    const wirePt0 = await cdp.evaluate(`(() => {
      const step = [...document.querySelectorAll('.react-flow__node')].find((n) => n.querySelector('.gm-step'));
      const r = step.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.bottom - 2 };
    })()`);
    await mouse('mouseMoved', wirePt0.x, wirePt0.y);
    await sleep(400);
    const op = await cdp.evaluate(`getComputedStyle(document.querySelectorAll('.gm-edge-insert')[0]).opacity`);
    check('insert button visible on edge hover', op === '1', `opacity=${op}`);
    const clearOfBox = await cdp.evaluate(`(() => {
      const step = [...document.querySelectorAll('.react-flow__node')].find((n) => n.querySelector('.gm-step'));
      const btn = document.querySelectorAll('.gm-edge-insert')[0];
      if (!step || !btn) return null;
      const sr = step.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      return { stepRight: Math.round(sr.right), btnCx: Math.round(br.left + br.width / 2) };
    })()`);
    check('insert button clear of the step box on zero-gap edge', !!clearOfBox && clearOfBox.btnCx >= clearOfBox.stepRight - 4, JSON.stringify(clearOfBox));
    await clickInsertBtn(b0, wirePt0);
  }
  // chooser appears (no automatic guessing): pick the Transition+Step pair
  const chooserCount1 = await cdp.evaluate(`document.querySelectorAll('.insert-chooser .btn').length`);
  check('chooser offers insertion options', chooserCount1 >= 3, `options=${chooserCount1}`);
  await cdp.evaluate(`[...document.querySelectorAll('.insert-chooser .btn')].find((b) => b.textContent.includes('Transición') && b.textContent.includes('Etapa'))?.click()`);
  await sleep(900);
  let c = await counts();
  for (let i = 0; i < 25 && c.edges !== c0.edges + 2; i++) {
    await sleep(400);
    c = await counts();
  }
  check('pair inserted between step and transition', c.nodes === c0.nodes + 2 && c.edges === c0.edges + 2 && c.transitions === c0.transitions + 1 && c.steps === c0.steps + 1, JSON.stringify(c));
  const tTopAfter = await nodeTop('.gm-transition', 'Start_PB');
  check('downstream rippled down to make room', tTopBefore != null && tTopAfter > tTopBefore + 50, `before=${tTopBefore} after=${tTopAfter}`);

  // --- 2) single undo restores ---
  await cdp.evaluate(`document.activeElement?.blur()`);
  const wrap = await cdp.evaluate(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
  await mouse('mousePressed', wrap.left + 50, wrap.top + 70, { buttons: 1 });
  await sleep(100);
  await mouse('mouseReleased', wrap.left + 50, wrap.top + 70, { buttons: 0 });
  await sleep(400);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 2 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', modifiers: 2 });
  await sleep(700);
  c = await counts();
  check('one Ctrl+Z undoes the whole insertion', c.nodes === c0.nodes && c.edges === c0.edges, JSON.stringify(c));

  // --- 3) insert on Step->Action edge (third edge) ---
  const aRectBefore = await cdp.evaluate(`(() => {
    const el = [...document.querySelectorAll('.react-flow__node')].find((n) => n.querySelector('.gm-action'));
    return el ? el.getBoundingClientRect().left : null;
  })()`);
  // Hover the wire start (step right handle): the action edge's insert
  // button becomes visible via wire hover. Take the sole visible button.
  const aCenter = await cdp.evaluate(`(() => {
    const nodes = [...document.querySelectorAll('.react-flow__node')];
    const s1 = nodes.find((n) => n.querySelector('.gm-step') && n.textContent.includes('10'));
    const a1 = nodes.find((n) => n.querySelector('.gm-action'));
    if (!s1 || !a1) return null;
    const r1 = s1.getBoundingClientRect();
    const r2 = a1.getBoundingClientRect();
    return { x: (r1.right + r2.left) / 2, y: (r1.top + r1.height / 2 + (r2.top + r2.height / 2)) / 2 };
  })()`);
  await mouse('mouseMoved', aCenter.x, aCenter.y);
  await sleep(600);
  const b2 = await cdp.evaluate(`(() => {
    const vis = [...document.querySelectorAll('.gm-edge-insert')].filter((b) => getComputedStyle(b).opacity === '1');
    const b = vis[0];
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, visibleCount: vis.length };
  })()`);
  check('insert button exists on action edge', !!b2 && b2.visibleCount === 1, JSON.stringify(b2));
  if (b2) await clickInsertBtn(b2, aCenter);
  await sleep(400);
  await cdp.evaluate(`[...document.querySelectorAll('.insert-chooser .btn')].find((b) => b.textContent.includes('Acción'))?.click()`);
  await sleep(900);
  c = await counts();
  const aRectAfter = await cdp.evaluate(`(() => {
    const els = [...document.querySelectorAll('.react-flow__node')].filter((n) => n.querySelector('.gm-action'));
    return els.map((el) => Math.round(el.getBoundingClientRect().left));
  })()`);
  check('action inserted in chain', c.actions === c0.actions + 1 && c.edges === c0.edges + 1 && c.nodes === c0.nodes + 1, JSON.stringify(c));
  check('action rippled right to make room', aRectBefore != null && Math.max(...aRectAfter) > aRectBefore + 50, `before=${aRectBefore} after=${aRectAfter}`);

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
