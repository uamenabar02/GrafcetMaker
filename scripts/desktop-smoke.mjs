// GrafcetMaker desktop smoke test: launches the PACKAGED Electron app with
// isolated temp profile + library folders, drives it over CDP, and verifies:
//  1) app boots and creates/saves an initial diagram file on disk
//  2) opening a .grafcetio via CLI argument (file-association path) works
// Usage: npm run dist:win && npm run smoke:desktop
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const EXE = process.env.GRAFCETMAKER_EXE || join(ROOT, 'release', 'win-unpacked', 'GrafcetMaker.exe');
const PORT = 9223;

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

function listGrafcetFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.isDirectory() && !e.name.startsWith('.')) walk(full);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.grafcetio')) out.push(full);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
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

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-smoke-'));
console.log(`Smoke workspace: ${base}`);

// --- Run 1: fresh boot writes an initial diagram into the preset library ---
{
  const profile = join(base, 'profile1');
  const library = join(base, 'library1');
  let app;
  try {
    app = await launch({ profileDir: profile, libraryDir: library });
    const title = await waitForTitle(app, '');
    check('app boots and shows a diagram title', !!title, title || '');
    await sleep(2500); // autosave debounce + write
    const files = listGrafcetFiles(library);
    check('initial diagram file written to library folder', files.length >= 1, files.join(', '));
    // Multi-window: main process should spawn a second page/window.
    await app.evaluate(`window.grafcetDesktop?.openNewWindow({})`);
    await sleep(3000);
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const pages = targets.filter((t) => t.type === 'page');
    check('second window opens', pages.length >= 2, `${pages.length} pages`);
  } catch (e) {
    check('run 1 completed', false, String(e?.message || e));
  } finally {
    if (app) {
      try { app.ws.close(); } catch {}
      await killTree(app.child);
    }
  }
}

// --- Run 2: .grafcetio CLI argument (file-association path) opens it ---
{
  const profile = join(base, 'profile2');
  const library = join(base, 'library2');
  const userSample = join(ROOT, 'test', 'AGILE TECH - ST1, SEPARATOR.grafcetio');
  const sampleSrc = existsSync(userSample) ? userSample : join(ROOT, 'tests', 'fixtures', 'sample-basic.grafcetio');
  const sampleNeedle = existsSync(userSample) ? 'SEPARATOR' : 'Sample Basic';
  const sampleCopy = join(base, 'arg-test.grafcetio');
  copyFileSync(sampleSrc, sampleCopy);
  let app;
  try {
    app = await launch({ profileDir: profile, libraryDir: library, extraArgs: [sampleCopy] });
    const title = await waitForTitle(app, sampleNeedle);
    check('CLI .grafcetio argument opens the diagram', !!title, title || '');
    await sleep(1500);
    const files = listGrafcetFiles(library);
    check('opened diagram saved into library', files.length >= 1, files.join(', '));
  } catch (e) {
    check('run 2 completed', false, String(e?.message || e));
  } finally {
    if (app) {
      try { app.ws.close(); } catch {}
      await killTree(app.child);
    }
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
