// GrafcetMaker simulator live test: launches the PACKAGED Electron app with an
// isolated temp profile + library, opens a fixture diagram via the CLI argument
// (the real file-association path), and drives the simulator over CDP:
//  1) the I/O dock opens and offers the diagram's detected inputs as table rows
//  2) entering simulation shows the transport bar + live value column
//  3) setting the input and stepping evolves the active step (PP1 releases 10)
//  4) exiting simulation removes the bar and the live controls, keeps the dock
// Usage: npm run dist:win && node scripts/simulation-test.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const EXE = process.env.GRAFCETMAKER_EXE || join(ROOT, 'release', 'win-unpacked', 'GrafcetMaker.exe');
const PORT = 9224;

if (!existsSync(EXE)) {
  console.error(`FAIL: packaged exe not found at ${EXE} — run "npm run dist:win" first.`);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function waitForPage(child, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error('CDP endpoint never came up');
}

function connectCdp(wsUrl) {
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
    ws.onerror = (e) => rejectCdp(e);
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

async function launch({ profileDir, libraryDir, extraArgs = [] }) {
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(libraryDir, { recursive: true });
  const child = spawn(
    EXE,
    [`--user-data-dir=${profileDir}`, `--remote-debugging-port=${PORT}`, ...extraArgs],
    {
      env: {
        ...process.env,
        GRAFCETMAKER_USER_DATA_DIR: profileDir,
        GRAFCETMAKER_LIBRARY_DIR: libraryDir,
      },
      stdio: 'ignore',
      windowsHide: false,
    },
  );
  const wsUrl = await waitForPage(child);
  const cdp = await connectCdp(wsUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { child, ...cdp };
}

async function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {}
  await sleep(1200);
}

async function waitForTitle(cdp, needle, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (v && (!needle || v.includes(needle))) return v;
    await sleep(600);
  }
  return null;
}

const rectOf = (cdp, selector) =>
  cdp.evaluate(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`,
  );

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x, y, button: 'left', clickCount: 1, pointerType: 'mouse',
  });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x, y, button: 'left', clickCount: 1, pointerType: 'mouse',
  });
  await sleep(150);
}

async function click(cdp, selector) {
  const r = await rectOf(cdp, selector);
  if (!r) throw new Error(`element not found: ${selector}`);
  await clickAt(cdp, r.x, r.y);
}

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-sim-'));
console.log(`Simulation workspace: ${base}`);

// Fixture: S0 --(comment "PP1")--> S1 --(label "20")--> S2, continuous action
// OUT1 on S1. Mirrors real files: receptivity in comment, number in label.
const fixture = {
  version: '1.0',
  createdWith: 'grafcetmaker-sim-test',
  createdAt: '2026-12-17T00:00:00.000Z',
  counter: 6,
  meta: { title: 'SIM TEST', tags: [] },
  nodes: [
    { id: 's0', type: 'initialStep', position: { x: 400, y: 100 }, data: { label: '0' }, width: 60, height: 60 },
    { id: 't1', type: 'transition', position: { x: 400, y: 160 }, data: { label: '10', comment: 'PP1' }, width: 84, height: 90 },
    { id: 's1', type: 'step', position: { x: 400, y: 220 }, data: { label: '10' }, width: 60, height: 60 },
    { id: 't2', type: 'transition', position: { x: 400, y: 280 }, data: { label: '20' }, width: 84, height: 90 },
    { id: 's2', type: 'step', position: { x: 400, y: 340 }, data: { label: '20' }, width: 60, height: 60 },
    { id: 'a0', type: 'action', position: { x: 620, y: 220 }, data: { label: 'OUT1', actionType: 'continuous', actions: [{ symbol: 'B1', state: '1' }] }, width: 220, height: 92 },
  ],
  edges: [
    { id: 'e1', source: 's0', target: 't1', sourceHandle: 'bottom', targetHandle: 'top', type: 'grafcet' },
    { id: 'e2', source: 't1', target: 's1', sourceHandle: 'bottom', targetHandle: 'top', type: 'grafcet' },
    { id: 'e3', source: 's1', target: 't2', sourceHandle: 'bottom', targetHandle: 'top', type: 'grafcet' },
    { id: 'e4', source: 't2', target: 's2', sourceHandle: 'bottom', targetHandle: 'top', type: 'grafcet' },
    { id: 'e5', source: 's1', target: 'a0', sourceHandle: 'right', targetHandle: 'left', type: 'grafcet' },
  ],
};
const fixturePath = join(base, 'sim-test.grafcetio');
writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));

const profile = join(base, 'profile');
const library = join(base, 'library');
let app;
try {
  app = await launch({ profileDir: profile, libraryDir: library, extraArgs: [fixturePath] });
  const title = await waitForTitle(app, 'SIM TEST');
  check('fixture diagram opens', !!title, title || '');
  await sleep(1500); // let the canvas settle after fitView

  // 1) I/O dock opens and detects the diagram's inputs as a button
  await click(app, '.io-dock-btn');
  await sleep(400);
  const dockVisible = await app.evaluate(`!!document.querySelector('.symbols-dock')`);
  check('I/O dock opens from the header', dockVisible);
  const detectedBtn = await app.evaluate(`!!document.querySelector('.add-detected-btn')`);
  check('diagram inputs offered as "Add detected"', detectedBtn);
  // Row names live in <input value>, which is NOT part of textContent.
  const hasPP1Row = () =>
    app.evaluate(
      `[...document.querySelectorAll('.symbols-dock table tbody tr')].some((tr) => {
         const nameInput = tr.querySelector('input');
         return nameInput && nameInput.value.trim().toUpperCase() === 'PP1';
       })`,
    );
  await click(app, '.add-detected-btn');
  const rowAdded = await hasPP1Row();
  check('detected PP1 added to the symbol table', rowAdded);
  const liveHeader = await app.evaluate(
    `[...document.querySelectorAll('.symbols-dock table thead th')].some((th) => /live|valor/i.test(th.textContent || ''))`,
  );
  check('symbol table has a Live value column', liveHeader);
  const dashBefore = await app.evaluate(
    `[...document.querySelectorAll('.symbols-dock table tbody tr')].some(
       (tr) => (tr.querySelector('input')?.value || '').trim().toUpperCase() === 'PP1'
         && tr.querySelector('.sim-live-dash')?.textContent === '—')`,
  );
  check('live value is a dash outside simulation', dashBefore);

  // 2) enter simulation — the PP1 row now carries its live control
  await click(app, '.sim-enter-btn');
  await sleep(600);
  const barVisible = await app.evaluate(`!!document.querySelector('.sim-bar')`);
  check('simulation bar appears', barVisible);
  const activeLabel = await app.evaluate(
    `document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`,
  );
  check('initial step highlighted at start', activeLabel === '0', `active="${activeLabel}"`);
  const editingLocked = await app.evaluate(`!!(window.__gmLocked)`);
  check('editing disabled during simulation', editingLocked);
  const dockAuto = await app.evaluate(`!!document.querySelector('.symbols-dock')`);
  check('simulation keeps the I/O dock open', dockAuto);
  const inputVisible = await app.evaluate(
    `!!document.querySelector('.symbols-dock .sim-toggle[title="PP1"]')`,
  );
  check('PP1 row shows its live control while simulating', inputVisible);
  const barInputs = await app.evaluate(`!!document.querySelector('.sim-bar .sim-inputs')`);
  check('simulation bar no longer shows inputs', !barInputs);

  // 3) set PP1=1 in the dock and step: transition fires, step 10 becomes active
  await click(app, '.symbols-dock .sim-toggle[title="PP1"]');
  await sleep(200);
  const inputVal = await app.evaluate(
    `document.querySelector('.symbols-dock .sim-toggle[title="PP1"]')?.textContent || ''`,
  );
  check('PP1 toggle switches to 1', inputVal.trim() === '1', `value=${inputVal}`);
  await click(app, '.sim-bar .sim-btn:nth-of-type(2)'); // Step (Start is 1st)
  await sleep(400);
  const active2 = await app.evaluate(`document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`);
  check('with PP1=1 the sequence advances to step 10', active2 === '10', `active="${active2}"`);
  const actionOn = await app.evaluate(`!!document.querySelector('.gm-action.gm-sim-on')`);
  check('continuous action on step 10 lights up', actionOn);
  const b1Driven = await app.evaluate(
    `document.querySelector('.symbols-dock .sim-toggle[title="B1"]')?.textContent?.trim() || ''`,
  );
  check('step action writes B1=1 to its live value', b1Driven === '1', `value=${b1Driven}`);
  await click(app, '.symbols-dock .sim-toggle[title="B1"]');
  await sleep(250);
  const b1Manual = await app.evaluate(
    `document.querySelector('.symbols-dock .sim-toggle[title="B1"]')?.textContent?.trim() || ''`,
  );
  check('live value still accepts manual change during an active action', b1Manual === '0', `value=${b1Manual}`);

  // 4) unconditional transition: one more step moves to 20
  await click(app, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(400);
  const active3 = await app.evaluate(`document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`);
  check('unconditional transition advances to step 20', active3 === '20', `active="${active3}"`);

  // 5) exit simulation: the dock stays (symbol table) but the live inputs go
  await click(app, '.sim-bar .sim-exit');
  await sleep(500);
  const barGone = await app.evaluate(`!document.querySelector('.sim-bar')`);
  const activeGone = await app.evaluate(`!document.querySelector('.gm-sim-active')`);
  check('exit removes the simulation bar', barGone);
  check('exit clears the active highlight', activeGone);
  const stillUnlocked = await app.evaluate(`!(window.__gmLocked)`);
  check('lock restored after exit', stillUnlocked);
  const inputsGone = await app.evaluate(`!document.querySelector('.symbols-dock .sim-live-cell')`);
  const dockStill = await app.evaluate(`!!document.querySelector('.symbols-dock table')`);
  check('live controls leave with simulation', inputsGone);
  check('I/O dock stays open after simulation', dockStill);

  // 6) the header toggle closes the dock
  await click(app, '.io-dock-btn');
  await sleep(300);
  const dockGone2 = await app.evaluate(`!document.querySelector('.symbols-dock')`);
  check('I/O dock closes from the header', dockGone2);
} catch (e) {
  check('live simulation run completed', false, String(e?.message || e));
} finally {
  if (app) {
    try { app.ws.close(); } catch {}
    await killTree(app.child);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);