// Live CDP test (unpackaged Electron) for the structured Symbol/State sections:
//  - transition/action element panel has a collapsible section (chevron)
//  - condition rows stay in data.conditions; Comment text stays independent
//  - action rows stay in data.actions; action name/label stays independent
//  - structured transition conditions drive the simulator (not Comment)
//  - save indicator clears the open I/O dock
//  - symbol table shows addresses without ×N usage badges
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

const base = mkdtempSync(join(tmpdir(), 'grafcetmaker-structured-'));
const profile = join(base, 'profile');
const library = join(base, 'library');
mkdirSync(profile, { recursive: true });
mkdirSync(library, { recursive: true });
const fixturePath = join(library, 'struct-test.grafcetio');

writeFileSync(
  fixturePath,
  JSON.stringify(
    {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 5,
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 300, y: 60 }, data: { label: '0' }, width: 60, height: 60 },
        { id: 't1', type: 'transition', position: { x: 300, y: 160 }, data: { label: '10', comment: '' }, width: 84, height: 90 },
        { id: 's1', type: 'step', position: { x: 300, y: 290 }, data: { label: '10' }, width: 60, height: 60 },
        { id: 'a1', type: 'action', position: { x: 600, y: 40 }, data: { label: '', actionType: 'continuous' }, width: 220, height: 92 },
      ],
      edges: [
        { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e2', source: 't1', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
        { id: 'e3', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
      ],
      meta: {
        title: 'STRUCT TEST',
        tags: [],
        symbols: [
          { name: 'PP1', description: 'Start', address: '%I0.0', kind: 'input', dataType: 'Bool' },
          { name: 'C2', description: 'Sensor', address: '%I0.1', kind: 'input', dataType: 'Bool' },
          { name: 'MOTOR', description: 'Motor', address: '%Q0.0', kind: 'output', dataType: 'Bool' },
        ],
      },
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
        if (msg.error) rej(new Error(JSON.stringify(msg.error))); else res(msg.result);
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

const rectOf = (cdp, selector, idx = 0) =>
  cdp.evaluate(
    `(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${idx}]; if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`,
  );

async function click(cdp, selector, idx = 0) {
  const r = await rectOf(cdp, selector, idx);
  if (!r) throw new Error(`element not found: ${selector}[${idx}]`);
  await clickAt(cdp, r.x, r.y);
}

async function pressKey(cdp, key, code, vk, modifiers = 0) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  await sleep(120);
}

async function typeInto(cdp, selector, idx, text, { replace = false } = {}) {
  await click(cdp, selector, idx);
  if (replace) {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2,
    });
    await sleep(80);
  }
  await cdp.send('Input.insertText', { text });
  await sleep(160);
  await pressKey(cdp, 'Tab', 'Tab', 9);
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

  async function clickNode(selector, openedExpr) {
    for (let i = 0; i < 4; i++) {
      // Click a visible point of the node: the open I/O dock overlays the left
      // edge of the canvas, so the geometric centre may sit under it.
      const pt = await cdp.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        for (const fx of [0.5, 0.75, 0.25, 0.9, 0.62]) {
          for (const fy of [0.5, 0.4, 0.6]) {
            const x = r.left + r.width * fx;
            const y = r.top + r.height * fy;
            const hit = document.elementFromPoint(x, y);
            if (hit && (hit === el || el.contains(hit))) return { x, y };
          }
        }
        return null;
      })()`);
      if (!pt) return false;
      await clickAt(cdp, pt.x, pt.y);
      await sleep(400);
      if (await cdp.evaluate(openedExpr)) return true;
    }
    return false;
  }

  let title = '';
  for (let i = 0; i < 50; i++) {
    title = await cdp.evaluate(`document.querySelector('.title-input')?.value || ''`).catch(() => '');
    if (title === 'STRUCT TEST') break;
    await sleep(500);
  }
  check('seeded structured diagram opened', title === 'STRUCT TEST', title);
  await sleep(1400);

  // 1) I/O dock opening and save indicator clear of it
  await click(cdp, '.io-dock-btn');
  await sleep(400);
  const geom = await cdp.evaluate(`(() => {
    const d = document.querySelector('.symbols-dock')?.getBoundingClientRect();
    const s = document.querySelector('.save-indicator')?.getBoundingClientRect();
    if (!d || !s) return null;
    return { dockRight: Math.round(d.right), indLeft: Math.round(s.left) };
  })()`);
  check('save indicator clears the open I/O dock', !!geom && geom.indLeft >= geom.dockRight - 1, JSON.stringify(geom));
  const badgeText = await cdp.evaluate(`document.querySelector('.symbols-dock table')?.textContent || ''`);
  check('dock symbol table has no ×N usage badge', !/×/.test(badgeText));

  // 2) transition element panel: collapsible condition section
  await clickNode('.gm-transition', `!!document.querySelector('.node-editor .ne-struct-head')`);
  const headText = await cdp.evaluate(`document.querySelector('.node-editor .ne-struct-head')?.textContent || ''`);
  check('transition panel shows collapsible Condition section', /(condici|condition)/i.test(headText), headText.trim());
  const openStart = await cdp.evaluate(`!!document.querySelector('.node-editor .ne-struct-body')`);
  await click(cdp, '.node-editor .ne-struct-head');
  await sleep(200);
  const collapsed = await cdp.evaluate(
    `(() => { const h = document.querySelector('.node-editor .ne-struct-head');
       return !!h && h.getAttribute('aria-expanded') === 'false' && !document.querySelector('.node-editor .ne-struct-body'); })()`,
  );
  await click(cdp, '.node-editor .ne-struct-head');
  await sleep(200);
  const reopened = await cdp.evaluate(`!!document.querySelector('.node-editor .ne-struct-body')`);
  check('condition section collapses and re-expands', openStart && collapsed && reopened, `start=${openStart} collapsed=${collapsed} reopened=${reopened}`);

  // 3) Comment stays independent while adding two condition rows: PP1 = 1 OR C2 = 1
  await typeInto(cdp, '.node-editor .ne-row input.ne-input', 0, 'C2 = 0', { replace: true });
  await click(cdp, '.node-editor .ne-add-row');
  await sleep(250);
  await typeInto(cdp, '.node-editor .ne-struct-row .ne-sym', 0, 'PP1');
  await click(cdp, '.node-editor .ne-add-row');
  await sleep(250);
  await typeInto(cdp, '.node-editor .ne-struct-row .ne-sym', 1, 'C2');
  // switch the second row connector to OR
  await cdp.evaluate(`(() => {
    const sel = document.querySelector('.node-editor .ne-struct-row select.ne-op');
    if (!sel) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'OR');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(400);
  const commentState = await cdp.evaluate(`(() => {
    const inp = document.querySelector('.node-editor .ne-row input.ne-input');
    return { value: inp?.value || '', readOnly: !!inp?.readOnly };
  })()`);
  const commentText = await cdp.evaluate(`document.querySelector('.gm-transition-comment')?.textContent?.trim() || ''`);
  check(
    'condition rows leave Comment text independent and editable',
    commentState.value === 'C2 = 0' && !commentState.readOnly && commentText === 'C2 = 0',
    `input="${commentState.value}" readOnly=${commentState.readOnly} canvas="${commentText}"`,
  );
  const rowCountBadge = await cdp.evaluate(`document.querySelector('.node-editor .ne-struct-count')?.textContent?.trim() || ''`);
  check('condition section shows row count badge', rowCountBadge === '2', rowCountBadge);

  // 4) action element panel: action name stays descriptive, rows live in Actions section
  await clickNode('.gm-action', `/(acci|action)/i.test(document.querySelector('.node-editor .ne-struct-head')?.textContent || '')`);
  const actHead = await cdp.evaluate(`document.querySelector('.node-editor .ne-struct-head')?.textContent || ''`);
  check('action panel shows collapsible Actions section', /(accion|action)/i.test(actHead), actHead.trim());
  await typeInto(cdp, '.node-editor .ne-body > input.ne-input', 0, 'CERRAR PINZA', { replace: true });
  await click(cdp, '.node-editor .ne-add-row');
  for (let i = 0; i < 20; i++) {
    const ready = await cdp.evaluate(`document.querySelectorAll('.node-editor .ne-struct-row input').length >= 2`);
    if (ready) break;
    await sleep(100);
  }
  await sleep(150);
  await typeInto(cdp, '.node-editor .ne-struct-row .ne-sym', 0, 'MOTOR', { replace: true });
  await typeInto(cdp, '.node-editor .ne-struct-row .ne-state', 0, 'OPEN', { replace: true });
  await sleep(400);
  const actionName = await cdp.evaluate(`document.querySelector('.node-editor .ne-body > input.ne-input')?.value || ''`);
  const actionLabel = await cdp.evaluate(`document.querySelector('.gm-action-label')?.textContent?.trim() || ''`);
  check('action name input stays independent from action rows', actionName === 'CERRAR PINZA' && actionLabel === 'CERRAR PINZA', `input="${actionName}" canvas="${actionLabel}"`);

  // 5) autosave persisted both structured arrays and the descriptive action name
  let saved = null;
  for (let i = 0; i < 20; i++) {
    try {
      const raw = JSON.parse(readFileSync(fixturePath, 'utf8'));
      const t1 = raw.nodes?.find((n) => n.id === 't1');
      const a1 = raw.nodes?.find((n) => n.id === 'a1');
      if (
        t1?.data?.comment === 'C2 = 0' &&
        a1?.data?.label === 'CERRAR PINZA' &&
        a1?.data?.actions?.[0]?.symbol === 'MOTOR' &&
        a1?.data?.actions?.[0]?.state === 'OPEN'
      ) {
        saved = { t1, a1 };
        break;
      }
    } catch {}
    await sleep(500);
  }
  check(
    'structured rows, independent comment and action name saved to diagram file',
    !!saved &&
      Array.isArray(saved.t1.data.conditions) &&
      saved.t1.data.conditions.length === 2 &&
      saved.t1.data.conditions[1].op === 'OR' &&
      saved.t1.data.comment === 'C2 = 0' &&
      Array.isArray(saved.a1.data.actions) &&
      saved.a1.data.actions[0]?.symbol === 'MOTOR' &&
      saved.a1.data.actions[0]?.state === 'OPEN',
    saved ? JSON.stringify({ cond: saved.t1.data.conditions, comment: saved.t1.data.comment, label: saved.a1.data.label, act: saved.a1.data.actions }) : 'not saved',
  );

  // 6) deleting the row from Actions must NOT delete the action name
  await click(cdp, '.node-editor .ne-row-del');
  await sleep(400);
  const afterDelName = await cdp.evaluate(`document.querySelector('.node-editor .ne-body > input.ne-input')?.value || ''`);
  const afterDelLabel = await cdp.evaluate(`document.querySelector('.gm-action-label')?.textContent?.trim() || ''`);
  const rowsLeft = await cdp.evaluate(`document.querySelectorAll('.node-editor .ne-struct-row').length`);
  check(
    'deleting an Actions row keeps the action name',
    afterDelName === 'CERRAR PINZA' && afterDelLabel === 'CERRAR PINZA' && rowsLeft === 0,
    `input="${afterDelName}" canvas="${afterDelLabel}" rows=${rowsLeft}`,
  );

  // 7) simulator uses the structured conditions (PP1=1 OR C2=1), not Comment ("C2 = 0"):
  //    PP1=0, C2=1 → structured OR fires → step 10 even though Comment is false
  await click(cdp, '.sim-enter-btn');
  await sleep(700);
  const active0 = await cdp.evaluate(`document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`);
  check('simulation starts on step 0', active0 === '0', active0);
  const numericLive = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('.symbols-dock table tbody tr')];
    const row = rows.find((r) => r.querySelector('input')?.value === 'C2');
    return !!row?.querySelector('.sim-input-num');
  })()`);
  check('generated "= 1" condition maps to numeric live input', numericLive);
  await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('.symbols-dock table tbody tr')];
    const row = rows.find((r) => r.querySelector('input')?.value === 'C2');
    const inp = row?.querySelector('.sim-input-num');
    if (!inp) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '1');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(300);
  await click(cdp, '.sim-bar .sim-btn:nth-of-type(2)');
  await sleep(500);
  const active1 = await cdp.evaluate(`document.querySelector('.gm-sim-active .gm-node-text')?.textContent?.trim() || ''`);
  check('structured condition rows advance simulation (Comment text ignored)', active1 === '10', active1);
  await click(cdp, '.sim-bar .sim-exit');
  await sleep(400);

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
