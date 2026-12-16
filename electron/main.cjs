const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs/promises');

// Test/smoke hooks: keep packaged-app runs isolated from real user data.
if (process.env.GRAFCETMAKER_USER_DATA_DIR) {
  app.setPath('userData', process.env.GRAFCETMAKER_USER_DATA_DIR);
}
const presetLibraryDir = process.env.GRAFCETMAKER_LIBRARY_DIR || null;

let lastWindow = null;
let pendingOpenFile = null;
const windows = new Set();

const isGrafcetFile = (p) => typeof p === 'string' && p.toLowerCase().endsWith('.grafcetio');
const findGrafcetArg = (argv) => (argv || []).find(isGrafcetFile) || null;

function deliverOpenFile(filePath) {
  if (!filePath) return;
  const target =
    lastWindow && !lastWindow.isDestroyed()
      ? lastWindow
      : [...windows].find((w) => !w.isDestroyed());
  if (target) {
    target.webContents.send('gm:open-file', filePath);
    target.focus();
  } else {
    pendingOpenFile = filePath;
  }
}

function createWindow(opts = {}) {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 1000,
    minHeight: 650,
    title: 'GrafcetMaker',
    backgroundColor: '#f4f5f7',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  windows.add(win);
  lastWindow = win;
  win.on('closed', () => {
    windows.delete(win);
    if (lastWindow === win) lastWindow = [...windows].pop() || null;
    broadcastWindowCount();
  });

  let pendingFile = opts.filePath || null;
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('gm:window-count', BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
    broadcastWindowCount();
    if (!pendingFile && pendingOpenFile) {
      pendingFile = pendingOpenFile;
      pendingOpenFile = null;
    }
    if (pendingFile) {
      win.webContents.send('gm:open-file', pendingFile);
      pendingFile = null;
    }
  });

  if (process.env.GRAFCETMAKER_DEV_URL) {
    const url = new URL(process.env.GRAFCETMAKER_DEV_URL);
    if (opts.recordId) url.searchParams.set('recordId', opts.recordId);
    win.loadURL(url.toString());
  } else {
    const loadOpts = opts.recordId ? { query: { recordId: opts.recordId } } : undefined;
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), loadOpts);
  }
  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const f = findGrafcetArg(argv);
    if (f) deliverOpenFile(f);
    if (lastWindow) {
      if (lastWindow.isMinimized()) lastWindow.restore();
      lastWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    const initial = findGrafcetArg(process.argv);
    if (initial) pendingOpenFile = initial;
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    deliverOpenFile(filePath);
  });
}

// ---- filesystem IPC (diagrams live as real .grafcetio files on disk) ----

ipcMain.handle('gm:new-window', async (_e, payload) => {
  createWindow({
    filePath: payload && payload.path ? payload.path : undefined,
    recordId: payload && payload.recordId ? payload.recordId : undefined,
  });
  return true;
});

function broadcastWindowCount() {
  const alive = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  for (const w of alive) w.webContents.send('gm:window-count', alive.length);
}

ipcMain.handle('gm:window-count', async () =>
  BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length,
);

ipcMain.handle('gm:close-window', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) win.close();
  return true;
});

ipcMain.handle('gm:close-other-windows', async (e) => {
  const keep = BrowserWindow.fromWebContents(e.sender);
  let closed = 0;
  for (const w of BrowserWindow.getAllWindows()) {
    if (w !== keep && !w.isDestroyed()) {
      w.close();
      closed++;
    }
  }
  return closed;
});

ipcMain.handle('gm:choose-directory', async () => {
  if (presetLibraryDir) return presetLibraryDir;
  const res = await dialog.showOpenDialog({
    title: 'GrafcetMaker — elegir carpeta de GRAFCETs',
    properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
});

ipcMain.handle('gm:choose-save-path', async (_e, defaultPath) => {
  const res = await dialog.showSaveDialog({
    title: 'GrafcetMaker — Guardar como',
    defaultPath: defaultPath || undefined,
    filters: [{ name: 'GrafcetMaker Project', extensions: ['grafcetio'] }],
    properties: ['showOverwriteConfirmation', 'createDirectory'],
  });
  return res.canceled || !res.filePath ? null : res.filePath;
});

async function walkGrafcetFiles(dir, depth, out) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && depth < 4) await walkGrafcetFiles(full, depth + 1, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.grafcetio')) {
      out.push(full);
    }
  }
  return out;
}

ipcMain.handle('gm:list-grafcet-files', async (_e, dir) => {
  return walkGrafcetFiles(dir, 0, []);
});

ipcMain.handle('gm:read-text-file', async (_e, filePath) => {
  return fs.readFile(filePath, 'utf8');
});

ipcMain.handle('gm:write-text-file', async (_e, filePath, content) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
  return true;
});

ipcMain.handle('gm:write-binary-file', async (_e, filePath, bytes) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, Buffer.from(bytes));
  return true;
});

ipcMain.handle('gm:stat-file', async (_e, filePath) => {
  try {
    const st = await fs.stat(filePath);
    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  }
});

ipcMain.handle('gm:move-file', async (_e, src, dst) => {
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.rename(src, dst);
  return true;
});

ipcMain.handle('gm:delete-file', async (_e, filePath) => {
  try {
    await fs.unlink(filePath);
    return true;
  } catch {
    return false;
  }
});
