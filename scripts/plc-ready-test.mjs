// Verify PLC-ready features live via CDP (unpackaged Electron):
//  1) validation popover flags undefined + unused I/O symbols
//  2) symbols dialog shows the address only (no where-used ×N badge)
//  3) CSV export (Schneider format) writes symbols-schneider.csv into the library
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9230;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-plcready-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });

writeFileSync(
  join(library, 'plc-ready.grafcetio'),
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 5,
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 200, y: 80 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 't1', type: 'transition', position: { x: 200, y: 220 }, data: { label: 'Start_PB AND Undefined_Sig', comment: '' }, width: 84, height: 90 },
        { id: 's1', type: 'step', position: { x: 200, y: 380 }, data: { label: '10' }, width: 60, height: 60 },
        { id: 'a1', type: 'action', position: { x: 330, y: 350 }, data: { label: 'Motor_Out', actionType: 'continuous', time: '', condition: '' }, width: 220, height: 120 },
      ],
      edges: [
        { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e2', source: 't1', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e3', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
      ],
      meta: {
        title: 'PLC Ready',
        tags: [],
        symbols: [
          { name: 'Start_PB', description: 'Start pushbutton', address: '%I0.0', kind: 'input', dataType: 'Bool' },
          { name: 'Motor_Out', description: 'Motor', address: '%Q0.0', kind: 'output', dataType: 'Bool' },
          { name: 'Unused_Sym', description: 'Spare', address: '%I0.9', kind: 'input', dataType: 'Bool' },
        ],
      },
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
    if (title === 'PLC Ready') break;
    await sleep(500);
  }
  check('seeded PLC diagram opened', title === 'PLC Ready', title);
  await sleep(1200);

  // --- 1) validation popover: undefined + unused symbols ---
  await cdp.evaluate(`document.querySelector('.tidy-anchor > button.tool-btn')?.click()`);
  await sleep(800);
  const popText = await cdp.evaluate(`document.querySelector('.tidy-popover')?.textContent || ''`);
  check('validation flags undefined signal', popText.includes('UNDEFINED_SIG'), popText.slice(0, 160));
  check('validation flags unused symbol', popText.includes('Unused_Sym'), popText.slice(0, 160));

  // --- 2) symbols dialog shows addresses only, no ×N usage badge ---
  await cdp.evaluate(`[...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('⋯'))?.click()`);
  await sleep(600);
  await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent !== null && /I\\/O/.test(x.textContent || '') && /(mbol|ímbol)/i.test(x.textContent || ''));
    b?.click();
    return !!b;
  })()`);
  await sleep(900);
  const symbolsInfo = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('.dialog tbody tr')];
    const rowFor = (name) => {
      const tr = rows.find((r) => r.querySelectorAll('input')[0]?.value === name);
      if (!tr) return { text: '', address: '' };
      return { text: tr.textContent || '', address: tr.querySelectorAll('input')[2]?.value || '' };
    };
    return {
      start: rowFor('Start_PB'),
      motor: rowFor('Motor_Out'),
      unused: rowFor('Unused_Sym'),
      anyTimes: rows.some((r) => /×/.test(r.textContent || '')),
    };
  })()`);
  console.log('symbols rows:', JSON.stringify(symbolsInfo));
  check('address still shown for wired symbols', symbolsInfo.start.address === '%I0.0' && symbolsInfo.motor.address === '%Q0.0');
  check('no ×N usage badge anywhere in symbol table', !symbolsInfo.anyTimes);

  // --- 3) CSV export (Schneider) ---
  await cdp.evaluate(`(() => {
    const sel = document.querySelector('.dialog-head select');
    if (!sel) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'schneider');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(300);
  await cdp.evaluate(`[...document.querySelectorAll('.dialog-head button')].find((b) => b.textContent.includes('⭳'))?.click()`);
  await sleep(1500);
  const csvPath = join(library, 'symbols-schneider.csv');
  let csvOk = false;
  let csvDetail = '';
  if (existsSync(csvPath)) {
    const csv = readFileSync(csvPath, 'utf8');
    csvOk =
      csv.startsWith('Variable;Type;Address;Comment') &&
      csv.includes('Start_PB;Bool;%I0.0') &&
      csv.includes('Motor_Out;Bool;%Q0.0');
    csvDetail = csv.split('\r\n').slice(0, 3).join(' | ');
  }
  check('Schneider CSV exported into library', csvOk, csvDetail || `exists=${existsSync(csvPath)}`);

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
