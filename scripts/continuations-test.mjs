// Verify grafcet.io-style hover continuation presets with REAL mouse input via CDP:
//  step hover -> transition preset creates+connects; transition hover -> step preset;
//  step right preset -> action; action below preset -> parallel action;
//  transition AND preset -> divergence; divergence hover -> branch step preset.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9229;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-cont-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

// Seed a spaced-out chain so preset bars land in free gaps between elements.
writeFileSync(
  join(library, 'preset-test.grafcetio'),
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 4,
      nodes: [
        { id: 'initial-step-0', type: 'initialStep', position: { x: 200, y: 80 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 'transition-0', type: 'transition', position: { x: 200, y: 300 }, data: { label: '', comment: '' }, width: 84, height: 90 },
        { id: 'step-10', type: 'step', position: { x: 200, y: 520 }, data: { label: '10' }, width: 60, height: 60 },
      ],
      edges: [
        { id: 'e-1', source: 'initial-step-0', sourceHandle: 'bottom', target: 'transition-0', targetHandle: 'top', type: 'grafcet' },
        { id: 'e-2', source: 'transition-0', sourceHandle: 'bottom', target: 'step-10', targetHandle: 'top', type: 'grafcet' },
      ],
      meta: { title: 'Preset Test', tags: [] },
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

  for (let i = 0; i < 40; i++) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v === 'Preset Test') break;
    await sleep(500);
  }
  await sleep(1500);

  const mouse = (type, x, y, extra = {}) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const clickAt = async (x, y) => {
    // Travel to the target first (like a real user) so :hover engages.
    await mouse('mouseMoved', x, y);
    await sleep(250);
    await mouse('mousePressed', x, y, { buttons: 1 });
    await sleep(120);
    await mouse('mouseReleased', x, y, { buttons: 0 });
    await sleep(700);
  };
  const nodeRect = (kindCls, last = true) =>
    cdp.evaluate(`(() => {
      const els = [...document.querySelectorAll('.react-flow__node')].filter((n) => n.querySelector('${kindCls}'));
      const el = ${last ? 'els[els.length - 1]' : 'els[0]'};
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  const presetRect = (kindCls, titleNeedle, last = true) =>
    cdp.evaluate(`(() => {
      const els = [...document.querySelectorAll('.react-flow__node')].filter((n) => n.querySelector('${kindCls}'));
      const el = ${last ? 'els[els.length - 1]' : 'els[0]'};
      if (!el) return null;
      const btn = [...el.querySelectorAll('.gm-preset')].find((b) => (b.getAttribute('title') || '').includes('${titleNeedle}'));
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
  const hoverNode = async (kindCls, last = true) => {
    const p = await nodeRect(kindCls, last);
    if (!p) return null;
    // Presets appear on CLICK (selection), not on hover.
    await mouse('mouseMoved', p.x, p.y);
    await sleep(300);
    await mouse('mousePressed', p.x, p.y, { buttons: 1 });
    await sleep(120);
    await mouse('mouseReleased', p.x, p.y, { buttons: 0 });
    await sleep(450);
    // Close the NodeEditor panel (selection/presets stay): it can cover
    // preset buttons on the node's right/below side.
    await cdp.evaluate(`[...document.querySelectorAll('.node-editor button')].find((b) => b.textContent.includes('✕'))?.click()`);
    await sleep(300);
    return p;
  };
  const counts = () =>
    cdp.evaluate(`({
      nodes: document.querySelectorAll('.react-flow__node').length,
      edges: document.querySelectorAll('.react-flow__edge').length,
      steps: document.querySelectorAll('.gm-step').length,
      transitions: document.querySelectorAll('.gm-transition').length,
      actions: document.querySelectorAll('.gm-action').length,
      divergences: document.querySelectorAll('.gm-divergence').length,
    })`);
  const deselect = async () => {
    const wrap = await cdp.evaluate(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
    await cdp.evaluate(`document.activeElement?.blur()`);
    await mouse('mousePressed', wrap.left + 50, wrap.top + 70, { buttons: 1 });
    await sleep(100);
    await mouse('mouseReleased', wrap.left + 50, wrap.top + 70, { buttons: 0 });
    await sleep(400);
  };

  // wait until ReactFlow has measured handles and rendered edges (can lag under load)
  for (let i = 0; i < 50; i++) {
    const n = await cdp.evaluate(`document.querySelectorAll('.react-flow__edge').length`).catch(() => 0);
    if (n > 0) break;
    await sleep(400);
  }
  const c0 = await counts();
  console.log('initial:', JSON.stringify(c0));

  // --- step hover presets (first step: free gap below it) ---
  await hoverNode('.gm-step', false);
  const barOpacity = await cdp.evaluate(`(() => {
    const el = [...document.querySelectorAll('.react-flow__node')].find((n) => n.querySelector('.gm-step'));
    const bar = el?.querySelector('.gm-presets');
    return bar ? getComputedStyle(bar).opacity : null;
  })()`);
  check('step hover shows preset bar', barOpacity === '1', `opacity=${barOpacity}`);

  const tRect = await presetRect('.gm-step', 'transición', false);
  check('step has transition preset', !!tRect, JSON.stringify(tRect));
  if (tRect) await clickAt(tRect.x, tRect.y);
  // initial step already has a transition below -> branch chooser must appear
  const branchOpts1 = await cdp.evaluate(`document.querySelectorAll('.insert-chooser .btn').length`);
  check('branch chooser appears for occupied direction', branchOpts1 >= 2, `options=${branchOpts1}`);
  await cdp.evaluate(`[...document.querySelectorAll('.insert-chooser .btn')].find((b) => b.textContent.includes('Nueva rama'))?.click()`);
  await sleep(900);
  let c = await counts();
  check('transition preset creates transition + edge', c.transitions === c0.transitions + 1 && c.edges === c0.edges + 1, JSON.stringify(c));

  // --- transition hover presets ---
  await deselect();
  await hoverNode('.gm-transition');
  const sRect = await presetRect('.gm-transition', 'etapa');
  check('transition has step preset', !!sRect);
  if (sRect) await clickAt(sRect.x, sRect.y);
  c = await counts();
  check('step preset creates step + edge', c.steps === c0.steps + 1 && c.nodes === c0.nodes + 2, JSON.stringify(c));

  // --- step right action preset ---
  await deselect();
  await hoverNode('.gm-step');
  const aRect = await presetRect('.gm-step', 'derecha');
  check('step has right-action preset', !!aRect, JSON.stringify(aRect));
  if (aRect) await clickAt(aRect.x, aRect.y);
  c = await counts();
  check('right-action preset creates action', c.actions === 1, JSON.stringify(c));

  // --- action below preset (parallel action on same step) ---
  await deselect();
  await hoverNode('.gm-action');
  const abRect = await presetRect('.gm-action', 'debajo');
  check('action has below preset', !!abRect, JSON.stringify(abRect));
  if (abRect) await clickAt(abRect.x, abRect.y);
  c = await counts();
  check('below-action preset creates second action', c.actions === 2, JSON.stringify(c));

  // --- transition AND divergence preset ---
  await deselect();
  await hoverNode('.gm-transition');
  const andRect = await presetRect('.gm-transition', 'AND');
  check('transition has AND divergence preset', !!andRect, JSON.stringify(andRect));
  const beforeAndEdges = c.edges;
  if (andRect) await clickAt(andRect.x, andRect.y);
  await sleep(400);
  await cdp.evaluate(`[...document.querySelectorAll('.insert-chooser .btn')].find((b) => b.textContent.includes('Nueva rama'))?.click()`);
  await sleep(900);
  c = await counts();
  check('AND preset creates divergence + rendered edge', c.divergences >= 1 && c.edges === beforeAndEdges + 1, JSON.stringify(c));

  // --- divergence step preset (branch) ---
  await deselect();
  await hoverNode('.gm-divergence');
  const dRect = await presetRect('.gm-divergence', 'etapa');
  check('divergence has step preset', !!dRect, JSON.stringify(dRect));
  const beforeBranch = c.steps;
  if (dRect) await clickAt(dRect.x, dRect.y);
  c = await counts();
  check('divergence step preset creates branch step', c.steps === beforeBranch + 1, JSON.stringify(c));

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
