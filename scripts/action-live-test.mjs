// Live CDP test (unpackaged Electron): structured Action rows drive live values.
// Seeds a diagram matching the reported case: step 10 owns a continuous action
// with Actions rows PP1 = 1 and B1 = 1. While step 10 is active the Live value
// cells must show 1; manual edits must still work and persist while the action
// output is unchanged.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9233;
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

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-action-live-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

writeFileSync(
  join(library, 'action-live.grafcetio'),
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-12-18T00:00:00.000Z',
      counter: 8,
      meta: {
        title: 'ACTION LIVE',
        tags: [],
        symbols: [
          { name: 'PP1', description: 'Start', address: '%I0.0', kind: 'input', dataType: 'Bool' },
          { name: 'B1', description: 'Presence', address: '%I0.1', kind: 'input', dataType: 'Bool' },
        ],
      },
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 300, y: 60 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 't0', type: 'transition', position: { x: 300, y: 160 }, data: { label: '1', comment: '' }, width: 84, height: 90 },
        { id: 's1', type: 'step', position: { x: 300, y: 290 }, data: { label: '10' }, width: 60, height: 60 },
        { id: 't1', type: 'transition', position: { x: 300, y: 390 }, data: { label: '2', comment: 'C2' }, width: 84, height: 90 },
        { id: 's2', type: 'step', position: { x: 300, y: 520 }, data: { label: '20' }, width: 60, height: 60 },
        {
          id: 'a1',
          type: 'action',
          position: { x: 620, y: 290 },
          data: {
            label: 'WAIT PP1',
            actionType: 'continuous',
            actions: [
              { symbol: 'PP1', state: '1' },
              { symbol: 'B1', state: '1' },
            ],
          },
          width: 220,
          height: 92,
        },
      ],
      edges: [
        { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't0', targetHandle: 'top', type: 'grafcet' },
        { id: 'e2', source: 't0', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e3', source: 's1', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e4', source: 't1', sourceHandle: 'bottom', target: 's2', targetHandle: 'top', type: 'grafcet' },
        { id: 'e5', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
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
    env: {
      ...process.env,
      GRAFCETMAKER_USER_DATA_DIR: profile,
      GRAFCETMAKER_LIBRARY_DIR: library,
    },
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
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x, y, button: 'left', clickCount: 1, pointerType: 'mouse',
  });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x, y, button: 'left', clickCount: 1, pointerType: 'mouse',
  });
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

  let title = '';
  for (let i = 0; i < 50; i++) {
    title = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (title === 'ACTION LIVE') break;
    await sleep(500);
  }
  check('seeded action diagram opened', title === 'ACTION LIVE', title);
  await sleep(1200);

  const liveText = (name) =>
    cdp.evaluate(
      `document.querySelector('.symbols-dock .sim-toggle[title="${name}"]')?.textContent?.trim() || ''`,
    );

  // Enter simulation: the action rows themselves make PP1/B1 live controls,
  // even though no transition condition mentions them.
  await click(cdp, '.sim-enter-btn');
  await sleep(650);
  const controls = await cdp.evaluate(`(() => ({
    pp1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="PP1"]'),
    b1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="B1"]'),
  }))()`);
  check('action-row symbols get live controls', controls.pp1 && controls.b1, JSON.stringify(controls));
  check(
    'live values start at 0 before the action activates',
    (await liveText('PP1')) === '0' && (await liveText('B1')) === '0',
    `PP1=${await liveText('PP1')} B1=${await liveText('B1')}`,
  );

  // Step into step 10: continuous action on → live values become 1.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(450);
  const active = await cdp.evaluate(
    `document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`,
  );
  const pp1Driven = await liveText('PP1');
  const b1Driven = await liveText('B1');
  check('step 10 is active', active === '10', active);
  check(
    'active action writes PP1=1 and B1=1 to the live values',
    pp1Driven === '1' && b1Driven === '1',
    `PP1=${pp1Driven} B1=${b1Driven}`,
  );

  // Manual edit while the action is active must still work.
  await click(cdp, '.symbols-dock .sim-toggle[title="PP1"]');
  await sleep(250);
  const pp1Manual = await liveText('PP1');
  const b1Still = await liveText('B1');
  check('manual edit overrides the live value (PP1 1→0)', pp1Manual === '0' && b1Still === '1', `PP1=${pp1Manual} B1=${b1Still}`);

  // Next step with unchanged action output keeps the manual override.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(350);
  const pp1AfterTick = await liveText('PP1');
  check('manual override persists while the action output is unchanged', pp1AfterTick === '0', `PP1=${pp1AfterTick}`);

  // Reset and step again: the action re-drives PP1 to 1.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(3)');
  await sleep(300);
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(400);
  const pp1ResetDriven = await liveText('PP1');
  check('re-activated action writes PP1=1 again', pp1ResetDriven === '1', `PP1=${pp1ResetDriven}`);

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
