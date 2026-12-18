// Live CDP test (unpackaged Electron): structured Action rows drive live values
// according to the action type. Seeds step 10 owning:
//   - continuous action (PP1=1, B1=1) and pulse action (P1=1)
//   - limited action (L1=1, 2 s) and delayed action (D1=1, 2 s)
//   - a pulse action chained from the continuous action (Q1=1)
// On activation continuous/limited/pulses show 1 and delayed shows 0; pulses
// clear next tick; after 2 s real time limited restores and delayed applies;
// manual edits still override.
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
          { name: 'P1', description: 'Pulse output', address: '%Q0.0', kind: 'output', dataType: 'Bool' },
          { name: 'L1', description: 'Limited output', address: '%Q0.1', kind: 'output', dataType: 'Bool' },
          { name: 'D1', description: 'Delayed output', address: '%Q0.2', kind: 'output', dataType: 'Bool' },
          { name: 'Q1', description: 'Chained pulse output', address: '%Q0.3', kind: 'output', dataType: 'Bool' },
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
        {
          id: 'a2',
          type: 'action',
          position: { x: 620, y: 430 },
          data: {
            label: 'PULSE OUT',
            actionType: 'pulse',
            actions: [{ symbol: 'P1', state: '1' }],
          },
          width: 220,
          height: 92,
        },
        {
          id: 'a3',
          type: 'action',
          position: { x: 620, y: 560 },
          data: {
            label: 'LIMITED OUT',
            actionType: 'limited',
            time: '2s',
            actions: [{ symbol: 'L1', state: '1' }],
          },
          width: 220,
          height: 92,
        },
        {
          id: 'a4',
          type: 'action',
          position: { x: 620, y: 690 },
          data: {
            label: 'DELAYED OUT',
            actionType: 'delayed',
            time: '2s',
            actions: [{ symbol: 'D1', state: '1' }],
          },
          width: 220,
          height: 92,
        },
        {
          id: 'a5',
          type: 'action',
          position: { x: 860, y: 290 },
          data: {
            label: 'SET Q1',
            actionType: 'pulse',
            actions: [{ symbol: 'Q1', state: '1' }],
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
        { id: 'e6', source: 's1', sourceHandle: 'right', target: 'a2', targetHandle: 'left', type: 'grafcet' },
        { id: 'e7', source: 's1', sourceHandle: 'right', target: 'a3', targetHandle: 'left', type: 'grafcet' },
        { id: 'e8', source: 's1', sourceHandle: 'right', target: 'a4', targetHandle: 'left', type: 'grafcet' },
        { id: 'e9', source: 'a1', sourceHandle: 'right', target: 'a5', targetHandle: 'left', type: 'grafcet' },
      ],
    },
    null,
    2,
  ),
);

const child = spawn(
  ELECTRON,
  [
    ROOT,
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    // The real-time loop check needs Chromium to keep ticking while CDP drives
    // the page (hidden/occluded windows throttle timers to ~1/s).
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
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
  const ALL = ['PP1', 'B1', 'P1', 'L1', 'D1', 'Q1'];
  const liveSnapshot = async (names = ALL) => {
    const vals = await Promise.all(names.map((n) => liveText(n)));
    return Object.fromEntries(names.map((n, i) => [n, vals[i]]));
  };
  const fmt = (s) => ALL.map((n) => `${n}=${s[n]}`).join(' ');

  // Enter simulation: the action rows themselves make PP1/B1 live controls,
  // even though no transition condition mentions them.
  await click(cdp, '.sim-enter-btn');
  await sleep(650);
  const controls = await cdp.evaluate(`(() => ({
    pp1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="PP1"]'),
    b1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="B1"]'),
    p1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="P1"]'),
    l1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="L1"]'),
    d1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="D1"]'),
    q1: !!document.querySelector('.symbols-dock .sim-live-cell .sim-toggle[title="Q1"]'),
  }))()`);
  check(
    'action-row symbols get live controls',
    Object.values(controls).every(Boolean),
    JSON.stringify(controls),
  );
  const startSnap = await liveSnapshot();
  check(
    'live values start at 0 before the action activates',
    ALL.every((n) => startSnap[n] === '0'),
    fmt(startSnap),
  );

  // Step into step 10: continuous PP1/B1=1, pulses P1/Q1=1, limited L1=1,
  // delayed D1 still 0 (not yet applied).
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(450);
  const active = await cdp.evaluate(
    `document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`,
  );
  const activated = await liveSnapshot();
  check('step 10 is active', active === '10', active);
  check(
    'activation drives continuous, both pulses and limited; delayed starts unchanged',
    activated.PP1 === '1' &&
      activated.B1 === '1' &&
      activated.P1 === '1' &&
      activated.Q1 === '1' &&
      activated.L1 === '1' &&
      activated.D1 === '0',
    fmt(activated),
  );

  // Manual edit while the action is active must still work.
  await click(cdp, '.symbols-dock .sim-toggle[title="PP1"]');
  await sleep(250);
  const manualSnap = await liveSnapshot();
  check(
    'manual edit overrides the live value (PP1 1→0)',
    manualSnap.PP1 === '0' &&
      manualSnap.B1 === '1' &&
      manualSnap.P1 === '1' &&
      manualSnap.Q1 === '1',
    fmt(manualSnap),
  );

  // Next tick: manual override persists; pulses drop to 0; continuous and
  // limited stay 1; delayed still 0 after only 0.1 s.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(350);
  const tickedSnap = await liveSnapshot();
  check(
    'manual override persists while the continuous action output is unchanged',
    tickedSnap.PP1 === '0' && tickedSnap.B1 === '1' && tickedSnap.L1 === '1' && tickedSnap.D1 === '0',
    fmt(tickedSnap),
  );
  check(
    'pulse live values clear on the next tick (direct and chained)',
    tickedSnap.P1 === '0' && tickedSnap.Q1 === '0',
    `P1=${tickedSnap.P1} Q1=${tickedSnap.Q1}`,
  );

  // Reset and step again: actions re-drive PP1/P1/Q1/L1=1 and D1=0.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(3)');
  await sleep(300);
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(400);
  const resetDriven = await liveSnapshot();
  check(
    're-activated actions write PP1=1, P1=1, Q1=1 and L1=1 again',
    resetDriven.PP1 === '1' &&
      resetDriven.P1 === '1' &&
      resetDriven.Q1 === '1' &&
      resetDriven.L1 === '1' &&
      resetDriven.D1 === '0',
    fmt(resetDriven),
  );

  // Run in real time: pulse is visible for one tick; at 1× the 2 s limited
  // timer restores and the 2 s delayed timer applies after ~2 real seconds.
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(3)');
  await sleep(350);
  await cdp.evaluate(`(() => {
    window.__gmSeen = { P1: false, Q1: false };
    clearInterval(window.__gmPulseWatch);
    window.__gmPulseWatch = setInterval(() => {
      for (const name of ['P1', 'Q1']) {
        const txt = document.querySelector('.symbols-dock .sim-toggle[title="' + name + '"]')?.textContent?.trim();
        if (txt === '1') window.__gmSeen[name] = true;
      }
    }, 15);
    return true;
  })()`);
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(1)'); // Start
  const runStart = Date.now();
  await sleep(550);
  const seen = await cdp.evaluate(`(() => { clearInterval(window.__gmPulseWatch); return window.__gmSeen; })()`);
  const runningPulses = await liveSnapshot();
  check(
    'pulses are visibly driven during real-time run and clear afterward',
    !!seen?.P1 && !!seen?.Q1 && runningPulses.P1 === '0' && runningPulses.Q1 === '0',
    `seen=${JSON.stringify(seen)} P1=${runningPulses.P1} Q1=${runningPulses.Q1}`,
  );
  await sleep(Math.max(0, 1050 - (Date.now() - runStart)));
  const before2s = await liveSnapshot();
  check(
    'at ~1 s the 2 s limited is still on and delayed still off',
    before2s.L1 === '1' && before2s.D1 === '0',
    `t=${Date.now() - runStart}ms ${fmt(before2s)}`,
  );
  await sleep(Math.max(0, 2700 - (Date.now() - runStart)));
  const after2s = await liveSnapshot();
  check(
    'after ~2.7 s real time limited restored (0) and delayed applied (1)',
    after2s.L1 === '0' && after2s.D1 === '1',
    `t=${Date.now() - runStart}ms ${fmt(after2s)}`,
  );
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(1)'); // Stop
  await sleep(250);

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
