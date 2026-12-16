// Verify Siemens .xlsx IO-table import/export live via CDP (unpackaged Electron):
//  1) fixture TIA-shaped xlsx imports 5 symbols
//  2) optional real file (GM_PLCTAGS_XLSX env) imports its full tag set
//  3) Siemens export writes symbols-siemens.xlsx (real ZIP workbook) into the library
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ELECTRON = join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'plctags-sample.xlsx');
const REAL = process.env.GM_PLCTAGS_XLSX || '';
const PORT = 9231;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
if (!existsSync(ELECTRON)) { console.error('electron.exe not found'); process.exit(1); }
if (!existsSync(FIXTURE)) { console.error('fixture missing'); process.exit(1); }

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-xlsx-'));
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
  await sleep(1200);

  // open symbols dialog via overflow menu
  await cdp.evaluate(`[...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('⋯'))?.click()`);
  await sleep(600);
  await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent !== null && /I\\/O/.test(x.textContent || '') && /(mbol|ímbol)/i.test(x.textContent || ''));
    b?.click();
    return !!b;
  })()`);
  await sleep(900);

  const importFile = async (absPath) => {
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const node = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: 'input[type="file"][accept*=".xlsx"]',
    });
    await cdp.send('DOM.setFileInputFiles', { nodeId: node.nodeId, files: [absPath] });
    await sleep(2000);
    return cdp.evaluate(
      `[...document.querySelectorAll('.dialog p')].map((p) => p.textContent).find((t) => t.includes('.xlsx')) || ''`,
    );
  };
  const rowNames = () =>
    cdp.evaluate(`[...document.querySelectorAll('.dialog tbody tr')].map((r) => r.querySelectorAll('input')[0]?.value || '')`);

  // 1) fixture import
  const msg1 = await importFile(FIXTURE);
  const names1 = await rowNames();
  check('fixture xlsx imports 5 symbols', /Importados 5|Imported 5/.test(msg1) && names1.includes('Start_Pushbutton'), `${msg1} rows=${names1.length}`);

  // 2) real Siemens file (optional, via env)
  if (REAL && existsSync(REAL)) {
    const msg2 = await importFile(REAL);
    const names2 = await rowNames();
    const m = /(?:Importados|Imported)\s+(\d+)/.exec(msg2);
    const added = m ? parseInt(m[1], 10) : 0;
    check('real PLCTags.xlsx imports its tag set (≥125 new)', added >= 125, `${msg2} rows=${names2.length}`);
  } else {
    console.log('SKIP real-file import (set GM_PLCTAGS_XLSX to enable)');
  }

  // 3) Siemens xlsx export
  await cdp.evaluate(`[...document.querySelectorAll('.dialog-head button')].find((b) => b.textContent.includes('⭳'))?.click()`);
  await sleep(1500);
  const outPath = join(library, 'symbols-siemens.xlsx');
  let ok = false;
  let detail = `exists=${existsSync(outPath)}`;
  if (existsSync(outPath)) {
    const bytes = readFileSync(outPath);
    const text = bytes.toString('utf8');
    ok = bytes[0] === 0x50 && bytes[1] === 0x4b && text.includes('PLC Tags') && text.includes('Start_Pushbutton');
    detail += ` size=${bytes.length}`;
  }
  check('Siemens export writes symbols-siemens.xlsx workbook', ok, detail);

  // 4) Siemens SDF + XML exports (second select in dialog head = Siemens format)
  const setFmt = async (v) => {
    await cdp.evaluate(`(() => {
      const sel = document.querySelectorAll('.dialog-head select')[1];
      if (!sel) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sel, '${v}');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(300);
    await cdp.evaluate(`[...document.querySelectorAll('.dialog-head button')].find((b) => b.textContent.includes('⭳'))?.click()`);
    await sleep(1500);
  };
  await setFmt('sdf');
  const sdfPath = join(library, 'symbols-siemens.sdf');
  const sdfText = existsSync(sdfPath) ? readFileSync(sdfPath, 'utf8') : '';
  check('Siemens SDF export written (quoted semicolons)', sdfText.startsWith('"Name";"Path"') && sdfText.includes('"Start_Pushbutton"'), sdfText.split('\r\n')[0] || `exists=${existsSync(sdfPath)}`);

  await setFmt('xml');
  const xmlPath = join(library, 'symbols-siemens.xml');
  const xmlText = existsSync(xmlPath) ? readFileSync(xmlPath, 'utf8') : '';
  check('Siemens XML export written (Simatic ML tag table)', xmlText.includes('<SW.Tags.PlcTagTable') && xmlText.includes('<Name>Start_Pushbutton</Name>'), `exists=${existsSync(xmlPath)}`);

  // 5) Beckhoff XML export via unified brand/format selects
  await cdp.evaluate(`(() => {
    const sel = document.querySelectorAll('.dialog-head select')[0];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'beckhoff');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(400);
  await setFmt('xml');
  const beckPath = join(library, 'symbols-beckhoff.xml');
  const beckText = existsSync(beckPath) ? readFileSync(beckPath, 'utf8') : '';
  check('Beckhoff XML export written (generic Variable list)', beckText.includes('<Variable') && beckText.includes('Start_Pushbutton'), `exists=${existsSync(beckPath)}`);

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
