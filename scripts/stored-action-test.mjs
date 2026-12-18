// Live CDP test (unpackaged Electron) for stored actions (set / reset).
// A stored action commits its row value ONCE on its trigger edge and stops; the
// value persists for the rest of the simulation. This fixture has step 10 owning:
//   - SET S1 = 1 (stored on activation)
//   - SET R1 = 1 (stored on activation)
//   - RESET R1 = 0 (stored on deactivation)
// Expected: entering step 10 stores S1=1 and R1=1; the actions are NOT left on.
// Leaving step 10 (C2=1) fires the reset, storing R1=0 (overwriting R1=1) while
// S1 stays 1. Both values persist afterward.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9236;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) {
  console.error('electron.exe not found');
  process.exit(1);
}

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-stored-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

const symbols = ['C2', 'S1', 'R1'];
writeFileSync(
  join(library, 'stored.grafcetio'),
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-12-18T00:00:00.000Z',
      counter: 9,
      meta: {
        title: 'STORED TEST',
        tags: [],
        symbols: [
          { name: 'C2', description: 'Advance input', address: '%I0.0', kind: 'input', dataType: 'Bool' },
          { name: 'S1', description: 'Set output', address: '%Q0.0', kind: 'output', dataType: 'Bool' },
          { name: 'R1', description: 'Set/reset output', address: '%Q0.1', kind: 'output', dataType: 'Bool' },
        ],
      },
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 300, y: 60 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 't0', type: 'transition', position: { x: 300, y: 160 }, data: { label: '1', comment: '' }, width: 84, height: 90 },
        { id: 's1', type: 'step', position: { x: 300, y: 290 }, data: { label: '10' }, width: 60, height: 60 },
        { id: 't1', type: 'transition', position: { x: 300, y: 390 }, data: { label: '20', comment: 'C2' }, width: 84, height: 90 },
        { id: 's2', type: 'step', position: { x: 300, y: 520 }, data: { label: '20' }, width: 60, height: 60 },
        {
          id: 'aSetS', type: 'action', position: { x: 620, y: 260 },
          data: { label: 'SET S1', actionType: 'set', actions: [{ symbol: 'S1', state: '1' }] }, width: 220, height: 92,
        },
        {
          id: 'aSetR', type: 'action', position: { x: 620, y: 380 },
          data: { label: 'SET R1', actionType: 'set', actions: [{ symbol: 'R1', state: '1' }] }, width: 220, height: 92,
        },
        {
          id: 'aResetR', type: 'action', position: { x: 620, y: 500 },
          data: { label: 'RESET R1', actionType: 'reset', actions: [{ symbol: 'R1', state: '0' }] }, width: 220, height: 92,
        },
      ],
      edges: [
        { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't0', targetHandle: 'top', type: 'grafcet' },
        { id: 'e2', source: 't0', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e3', source: 's1', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e4', source: 't1', sourceHandle: 'bottom', target: 's2', targetHandle: 'top', type: 'grafcet' },
        { id: 'e5', source: 's1', sourceHandle: 'right', target: 'aSetS', targetHandle: 'left', type: 'grafcet' },
        { id: 'e6', source: 's1', sourceHandle: 'right', target: 'aSetR', targetHandle: 'left', type: 'grafcet' },
        { id: 'e7', source: 's1', sourceHandle: 'right', target: 'aResetR', targetHandle: 'left', type: 'grafcet' },
      ],
    },
    null,
    2,
  ),
);

const child = spawn(
  ELECTRON,
  [ROOT, `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`],
  {
    env: { ...process.env, GRAFCETMAKER_USER_DATA_DIR: profile, GRAFCETMAKER_LIBRARY_DIR: library },
    stdio: 'ignore',
    windowsHide: false,
  },
);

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
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    };
  });
}

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, pointerType: 'mouse' });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, pointerType: 'mouse' });
  await sleep(180);
}
async function click(cdp, selector) {
  const r = await cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!r) throw new Error(`element not found: ${selector}`);
  await clickAt(cdp, r.x, r.y);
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
  await cdp.send('Page.bringToFront').catch(() => {});

  for (let i = 0; i < 50; i++) {
    const title = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (title === 'STORED TEST') break;
    await sleep(500);
  }
  await sleep(1000);

  const liveText = (name) =>
    cdp.evaluate(`document.querySelector('.symbols-dock .sim-toggle[title="${name}"]')?.textContent?.trim() || ''`);
  const snap = async () => {
    const vals = await Promise.all(symbols.map((n) => liveText(n)));
    return Object.fromEntries(symbols.map((n, i) => [n, vals[i]]));
  };
  const fmt = (s) => symbols.map((n) => `${n}=${s[n]}`).join(' ');
  // True when the action node carrying this label currently has the "on" class.
  const actionOn = (label) =>
    cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('.gm-action-label')].find((e) => e.textContent.trim() === ${JSON.stringify(label)});
      if (!el) return null;
      const node = el.closest('.gm-action');
      return node ? node.classList.contains('gm-sim-on') : null;
    })()`);
  const step = () => click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');

  await click(cdp, '.sim-enter-btn');
  await sleep(650);
  const initial = await snap();
  check('stored symbols start at 0', initial.S1 === '0' && initial.R1 === '0' && initial.C2 === '0', fmt(initial));

  // Enter step 10: both SET actions fire and store their values.
  await step();
  await sleep(400);
  const entered = await snap();
  check('entering step 10 stores S1=1 and R1=1', entered.S1 === '1' && entered.R1 === '1', fmt(entered));

  // One more tick while step 10 is still active: the SET actions must turn OFF
  // (they no longer assign) but the stored values persist.
  await step();
  await sleep(400);
  const stillIn = await snap();
  const setSOff = await actionOn('SET S1');
  const setROff = await actionOn('SET R1');
  check(
    'stored values persist and the SET actions are no longer active',
    stillIn.S1 === '1' && stillIn.R1 === '1' && setSOff === false && setROff === false,
    `${fmt(stillIn)} SETS1on=${setSOff} SETR1on=${setROff}`,
  );

  // Advance to step 20 (C2=1): leaving step 10 fires RESET R1, storing R1=0.
  await click(cdp, '.symbols-dock .sim-toggle[title="C2"]');
  await sleep(250);
  await step();
  await sleep(400);
  const left = await snap();
  check('leaving step 10 fires the reset: R1=0 while S1 stays 1', left.R1 === '0' && left.S1 === '1', fmt(left));

  // One more tick: the RESET action turns off but R1=0 and S1=1 persist.
  await step();
  await sleep(400);
  const settled = await snap();
  const resetOff = await actionOn('RESET R1');
  check(
    'stored values persist and the RESET action is no longer active',
    settled.R1 === '0' && settled.S1 === '1' && resetOff === false,
    `${fmt(settled)} RESETon=${resetOff}`,
  );

  const active = await cdp.evaluate(`document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`);
  check('simulation is on step 20', active === '20', active);

  await click(cdp, '.sim-bar .sim-exit');
  await sleep(350);
  const gone = await cdp.evaluate(`!document.querySelector('.symbols-dock .sim-live-cell')`);
  check('exit removes live controls', gone);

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