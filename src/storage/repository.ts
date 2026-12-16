import {
  DiagramRecord,
  GrafcetFile,
  SymbolEntry,
  VersionEntry,
  cleanFile,
  createEmptyDiagram,
  sanitizeImport,
  slugify,
  uid,
} from '../domain/model';

declare global {
  interface Window {
    grafcetDesktop?: {
      chooseDirectory: () => Promise<string | null>;
      listGrafcetFiles: (dir: string) => Promise<string[]>;
      readTextFile: (path: string) => Promise<string>;
      writeTextFile: (path: string, content: string) => Promise<boolean>;
      deleteFile: (path: string) => Promise<boolean>;
      onOpenFile: (cb: (path: string) => void) => void;
      openNewWindow: (payload: { path?: string; recordId?: string }) => Promise<boolean>;
      closeWindow?: () => Promise<boolean>;
      closeOtherWindows?: () => Promise<number>;
      windowCount?: () => Promise<number>;
      onWindowCount?: (cb: (n: number) => void) => void;
      chooseSavePath: (defaultPath?: string) => Promise<string | null>;
      writeBinaryFile: (path: string, bytes: Uint8Array) => Promise<boolean>;
      statFile?: (path: string) => Promise<{ mtimeMs: number; size: number } | null>;
      moveFile?: (src: string, dst: string) => Promise<boolean>;
    };
    showDirectoryPicker?: (opts?: any) => Promise<FileSystemDirectoryHandle>;
  }
}

export interface TrashEntry {
  /** Display name (relative path inside the trash, or title for local storage). */
  name: string;
  /** Repository-specific handle passed back to restore/purge. */
  path: string;
  /** Local-repository payload (full record) when applicable. */
  rec?: DiagramRecord;
}

/** Thrown by save() when the file on disk changed since it was loaded. */
export class SaveConflictError extends Error {
  readonly code = 'GM_CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'SaveConflictError';
  }
}

export interface Repository {
  kind: 'electron' | 'folder' | 'local';
  label: string;
  list: () => Promise<DiagramRecord[]>;
  save: (rec: DiagramRecord, opts?: { force?: boolean }) => Promise<DiagramRecord>;
  remove: (rec: DiagramRecord) => Promise<void>;
  listTrash?: () => Promise<TrashEntry[]>;
  restoreTrash?: (entry: TrashEntry) => Promise<boolean>;
  purgeTrash?: (entry: TrashEntry) => Promise<void>;
  backupFiles?: () => Promise<Array<{ name: string; data: string }>>;
  loadSymbols: () => Promise<SymbolEntry[]>;
  saveSymbols: (list: SymbolEntry[]) => Promise<void>;
  listHistory: (rec: DiagramRecord) => Promise<VersionEntry[]>;
  addHistory: (rec: DiagramRecord, file: GrafcetFile) => Promise<void>;
  chooseFolder?: () => Promise<boolean>;
  folderName?: string;
}

const now = () => new Date().toISOString();
const LS_KEY = 'grafcetmaker.library.v1';
const LS_TRASH_KEY = 'grafcetmaker.trash.v1';
const LS_SYMBOLS_KEY = 'grafcetmaker.symbols.v1';
const LS_DIR_KEY = 'grafcetmaker.folder';
const LS_CURRENT_KEY = 'grafcetmaker.current';
const HISTORY_KEEP = 10;

export const storage = {
  getCurrentId: () => localStorage.getItem(LS_CURRENT_KEY) || '',
  setCurrentId: (id: string) => localStorage.setItem(LS_CURRENT_KEY, id),
  getElectronDir: () => localStorage.getItem(LS_DIR_KEY) || '',
  setElectronDir: (d: string) => localStorage.setItem(LS_DIR_KEY, d),
};

const toPosix = (p: string) => p.replace(/\\/g, '/');
const stripExt = (p: string) => p.replace(/\.grafcetio$/i, '');
const baseOf = (p: string) => toPosix(p).split('/').pop() || p;
const folderOfRel = (rel: string) => {
  const parts = toPosix(rel).split('/');
  return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
};

function recFromFile(
  file: GrafcetFile,
  id: string,
  folder: string,
  path: string,
  updatedAt: string,
  mtime?: number,
): DiagramRecord {
  const stem = baseOf(path).replace(/\.grafcetio$/i, '');
  const metaTitle = file.meta?.title || '';
  // Filename on disk is the truth when it disagrees with the stored title
  // (file renamed outside the app); when slug-equal keep the pretty meta title.
  const title = (metaTitle && slugify(metaTitle) === slugify(stem) ? metaTitle : stem) || metaTitle || id;
  return {
    id,
    title,
    file,
    // Real on-disk modification time when available (matches Explorer).
    updatedAt: mtime != null ? new Date(mtime).toISOString() : updatedAt,
    tags: file.meta?.tags || [],
    folder,
    path,
    mtime,
  };
}

const sortRecords = (a: DiagramRecord, b: DiagramRecord) => {
  const pa = a.file.meta?.pinned ? 0 : 1;
  const pb = b.file.meta?.pinned ? 0 : 1;
  return pa - pb || b.updatedAt.localeCompare(a.updatedAt);
};

// ---- Local (localStorage) fallback ---------------------------------------

export class LocalRepository implements Repository {
  kind = 'local' as const;
  label = 'local';
  private readAll(): DiagramRecord[] {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.map((r: any) => ({
        ...r,
        versions: (r.versions || []).map((v: any) =>
          v && v.file ? v : { file: v, at: r.updatedAt || now() },
        ),
      }));
    } catch {
      return [];
    }
  }
  private writeAll(recs: DiagramRecord[]) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(recs));
    } catch {}
  }
  private readTrash(): DiagramRecord[] {
    try {
      const raw = localStorage.getItem(LS_TRASH_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  private writeTrash(recs: DiagramRecord[]) {
    try {
      localStorage.setItem(LS_TRASH_KEY, JSON.stringify(recs));
    } catch {}
  }
  async list() {
    return this.readAll().sort(sortRecords);
  }
  async save(rec: DiagramRecord) {
    const all = this.readAll();
    const existing = all.find((r) => r.id === rec.id);
    const merged: DiagramRecord = {
      ...rec,
      file: cleanFile(rec.file),
      versions: rec.versions ?? existing?.versions ?? [],
      updatedAt: now(),
      mtime: Date.now(),
    };
    this.writeAll([merged, ...all.filter((r) => r.id !== rec.id)]);
    return merged;
  }
  async remove(rec: DiagramRecord) {
    const all = this.readAll();
    const target = all.find((r) => r.id === rec.id) || rec;
    this.writeTrash([...this.readTrash(), target]);
    this.writeAll(all.filter((r) => r.id !== rec.id));
  }
  async listTrash(): Promise<TrashEntry[]> {
    return this.readTrash().map((r) => ({ name: r.title, path: r.id, rec: r }));
  }
  async restoreTrash(entry: TrashEntry): Promise<boolean> {
    const trash = this.readTrash();
    const found = trash.find((r) => r.id === entry.path) || entry.rec;
    if (!found) return false;
    this.writeTrash(trash.filter((r) => r.id !== entry.path));
    await this.save(found);
    return true;
  }
  async purgeTrash(entry: TrashEntry): Promise<void> {
    this.writeTrash(this.readTrash().filter((r) => r.id !== entry.path));
  }
  async backupFiles() {
    const out = this.readAll().map((r) => ({
      name: `${slugify(r.title)}.grafcetio`,
      data: JSON.stringify(cleanFile(r.file), null, 2),
    }));
    out.push({ name: '.grafcetmaker-symbols.json', data: JSON.stringify(await this.loadSymbols(), null, 2) });
    return out;
  }
  async loadSymbols(): Promise<SymbolEntry[]> {
    try {
      const raw = localStorage.getItem(LS_SYMBOLS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  async saveSymbols(list: SymbolEntry[]) {
    try {
      localStorage.setItem(LS_SYMBOLS_KEY, JSON.stringify(list));
    } catch {}
  }
  async listHistory(rec: DiagramRecord): Promise<VersionEntry[]> {
    const stored = this.readAll().find((r) => r.id === rec.id);
    return [...(stored?.versions || rec.versions || [])].reverse();
  }
  async addHistory(rec: DiagramRecord, file: GrafcetFile) {
    const all = this.readAll();
    const idx = all.findIndex((r) => r.id === rec.id);
    if (idx < 0) return;
    const versions = [...(all[idx].versions || []), { file: cleanFile(file), at: now() }].slice(-HISTORY_KEEP);
    all[idx] = { ...all[idx], versions };
    this.writeAll(all);
  }
}

// ---- Electron (native folder on disk) ------------------------------------

export class ElectronRepository implements Repository {
  kind = 'electron' as const;
  label = 'folder';
  folderName?: string;
  constructor(private dir: string) {
    this.folderName = dir.split(/[\\/]/).filter(Boolean).pop() || dir;
  }
  private join(...parts: string[]) {
    return [this.dir.replace(/[\\/]+$/, ''), ...parts.filter(Boolean)].join('\\');
  }
  private relId(absPath: string) {
    const normDir = toPosix(this.dir).replace(/\/$/, '');
    const normPath = toPosix(absPath);
    if (!normPath.toLowerCase().startsWith(normDir.toLowerCase())) {
      return `ext-${slugify(baseOf(normPath).replace(/\.grafcetio$/i, ''))}-${normPath.length}`;
    }
    return stripExt(normPath.slice(normDir.length).replace(/^\//, ''));
  }
  private relInside(absPath: string): string | null {
    const normDir = toPosix(this.dir).replace(/\/$/, '');
    const normPath = toPosix(absPath);
    return normPath.toLowerCase().startsWith(`${normDir.toLowerCase()}/`)
      ? normPath.slice(normDir.length + 1)
      : null;
  }
  private async stat(p: string): Promise<{ mtimeMs: number; size: number } | null> {
    try {
      return (await window.grafcetDesktop!.statFile?.(p)) ?? null;
    } catch {
      return null;
    }
  }
  private trashJoin(rel: string) {
    return this.join('.grafcetmaker-trash', rel);
  }
  private async uniqueDest(dest: string): Promise<string> {
    if (!(await this.stat(dest))) return dest;
    return dest.replace(/\.grafcetio$/i, `-${Date.now()}.grafcetio`);
  }
  private historyDir(title: string) {
    return this.join('.grafcetmaker-history', slugify(title));
  }
  async list() {
    const api = window.grafcetDesktop!;
    const paths = await api.listGrafcetFiles(this.dir);
    const out: DiagramRecord[] = [];
    for (const p of paths) {
      try {
        const text = await api.readTextFile(p);
        const file = sanitizeImport(JSON.parse(text));
        const rel = this.relId(p);
        const st = await this.stat(p);
        out.push(recFromFile(file, rel, folderOfRel(rel), p, file.createdAt || now(), st?.mtimeMs));
      } catch {}
    }
    return out.sort(sortRecords);
  }
  async save(rec: DiagramRecord, opts?: { force?: boolean }) {
    const api = window.grafcetDesktop!;
    const file = cleanFile(rec.file);
    let target = this.join(rec.folder || '', `${slugify(rec.title)}.grafcetio`);
    if (rec.path && slugify(rec.title) === slugify(baseOf(rec.path).replace(/\.grafcetio$/i, ''))) {
      target = rec.path;
    }
    if (!opts?.force && rec.mtime != null) {
      const current = rec.path || target;
      const st = await this.stat(current);
      if (st && st.mtimeMs !== rec.mtime) {
        throw new SaveConflictError(`File changed on disk since it was loaded: ${current}`);
      }
    }
    await api.writeTextFile(target, JSON.stringify(file, null, 2));
    if (rec.path && toPosix(rec.path) !== toPosix(target)) {
      await api.deleteFile(rec.path).catch(() => {});
    }
    const rel = this.relId(target);
    const st2 = await this.stat(target);
    return {
      ...rec,
      id: rel,
      path: target,
      folder: folderOfRel(rel),
      file,
      mtime: st2?.mtimeMs,
      updatedAt: st2 ? new Date(st2.mtimeMs).toISOString() : now(),
    };
  }
  async remove(rec: DiagramRecord) {
    const api = window.grafcetDesktop!;
    const src = rec.path || this.join(rec.folder || '', `${slugify(rec.title)}.grafcetio`);
    const rel = this.relInside(src) || baseOf(src);
    const dest = await this.uniqueDest(this.trashJoin(rel));
    await api.moveFile!(src, dest);
  }
  async listTrash(): Promise<TrashEntry[]> {
    const api = window.grafcetDesktop!;
    const paths = await api.listGrafcetFiles(this.trashJoin('')).catch(() => [] as string[]);
    return paths
      .map((p) => ({
        name: (this.relInside(p) || baseOf(p)).replace(/^\.grafcetmaker-trash\//, ''),
        path: p,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async restoreTrash(entry: TrashEntry): Promise<boolean> {
    const api = window.grafcetDesktop!;
    const rel = (this.relInside(entry.path) || baseOf(entry.path)).replace(/^\.grafcetmaker-trash\//, '');
    const dest = await this.uniqueDest(this.join(rel));
    await api.moveFile!(entry.path, dest);
    return true;
  }
  async purgeTrash(entry: TrashEntry): Promise<void> {
    await window.grafcetDesktop!.deleteFile(entry.path).catch(() => {});
  }
  async backupFiles() {
    const api = window.grafcetDesktop!;
    const paths = await api.listGrafcetFiles(this.dir).catch(() => [] as string[]);
    const out: Array<{ name: string; data: string }> = [];
    for (const p of paths) {
      try {
        out.push({ name: this.relInside(p) || baseOf(p), data: await api.readTextFile(p) });
      } catch {}
    }
    try {
      out.push({
        name: '.grafcetmaker-symbols.json',
        data: await api.readTextFile(this.join('.grafcetmaker-symbols.json')),
      });
    } catch {}
    return out;
  }
  async loadSymbols(): Promise<SymbolEntry[]> {
    try {
      const text = await window.grafcetDesktop!.readTextFile(this.join('.grafcetmaker-symbols.json'));
      const arr = JSON.parse(text);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  async saveSymbols(list: SymbolEntry[]) {
    await window.grafcetDesktop!.writeTextFile(
      this.join('.grafcetmaker-symbols.json'),
      JSON.stringify(list, null, 2),
    );
  }
  async listHistory(rec: DiagramRecord): Promise<VersionEntry[]> {
    const api = window.grafcetDesktop!;
    try {
      const paths = await api.listGrafcetFiles(this.historyDir(rec.title));
      const entries: VersionEntry[] = [];
      for (const p of paths) {
        try {
          const file = sanitizeImport(JSON.parse(await api.readTextFile(p)));
          const stamp = Number(baseOf(p).replace(/\.grafcetio$/i, ''));
          entries.push({ file, at: Number.isFinite(stamp) && stamp > 0 ? new Date(stamp).toISOString() : file.createdAt || now() });
        } catch {}
      }
      return entries.sort((a, b) => b.at.localeCompare(a.at));
    } catch {
      return [];
    }
  }
  async addHistory(rec: DiagramRecord, file: GrafcetFile) {
    const api = window.grafcetDesktop!;
    const dir = this.historyDir(rec.title);
    await api.writeTextFile(`${dir}\\${Date.now()}.grafcetio`, JSON.stringify(cleanFile(file), null, 2));
    const paths = await api.listGrafcetFiles(dir).catch(() => [] as string[]);
    const sorted = [...paths].sort();
    for (const p of sorted.slice(0, Math.max(0, sorted.length - HISTORY_KEEP))) {
      await api.deleteFile(p).catch(() => {});
    }
  }
  async chooseFolder() {
    const dir = await window.grafcetDesktop!.chooseDirectory();
    if (dir) {
      storage.setElectronDir(dir);
      return true;
    }
    return false;
  }
}

// ---- Browser File System Access (Chromium folder on disk) -----------------

export class FolderRepository implements Repository {
  kind = 'folder' as const;
  label = 'folder';
  folderName?: string;
  constructor(private handle: FileSystemDirectoryHandle) {
    this.folderName = handle.name;
  }
  private async navigate(segments: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
    let h = this.handle;
    for (const s of segments.filter(Boolean)) {
      h = await h.getDirectoryHandle(s, { create });
    }
    return h;
  }
  private async walk(h: FileSystemDirectoryHandle, prefix: string, depth: number, out: DiagramRecord[]) {
    // @ts-ignore async iterator
    for await (const entry of (h as any).values()) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (!entry.name.startsWith('.') && depth < 4) await this.walk(entry, rel, depth + 1, out);
      } else if (entry.name.toLowerCase().endsWith('.grafcetio')) {
        try {
          const fh = await entry.getFile();
          const text = await fh.text();
          const file = sanitizeImport(JSON.parse(text));
          out.push(recFromFile(file, stripExt(rel), folderOfRel(rel), rel, now(), fh.lastModified));
        } catch {}
      }
    }
  }
  async list() {
    const out: DiagramRecord[] = [];
    await this.walk(this.handle, '', 0, out);
    return out.sort(sortRecords);
  }
  async save(rec: DiagramRecord, opts?: { force?: boolean }) {
    const slug = slugify(rec.title);
    let rel = `${rec.folder ? `${rec.folder}/` : ''}${slug}.grafcetio`;
    if (rec.path && slug === slugify(baseOf(rec.path).replace(/\.grafcetio$/i, ''))) rel = rec.path;
    if (!opts?.force && rec.mtime != null && rec.path) {
      try {
        const pParts = rec.path.split('/');
        const pName = pParts.pop()!;
        const pDir = await this.navigate(pParts, false);
        const existing = await pDir.getFileHandle(pName, { create: false });
        const lastModified = (await existing.getFile()).lastModified;
        if (lastModified !== rec.mtime) {
          throw new SaveConflictError(`File changed on disk since it was loaded: ${rec.path}`);
        }
      } catch (e) {
        if (e instanceof SaveConflictError) throw e;
        // File/dir missing: not a conflict, the write below recreates it.
      }
    }
    const parts = rel.split('/');
    const name = parts.pop()!;
    const dir = await this.navigate(parts, true);
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await (fh as any).createWritable();
    await w.write(JSON.stringify(cleanFile(rec.file), null, 2));
    await w.close();
    if (rec.path && rec.path !== rel) {
      try {
        const oldParts = rec.path.split('/');
        const oldName = oldParts.pop()!;
        const oldDir = await this.navigate(oldParts, false);
        await oldDir.removeEntry(oldName);
      } catch {}
    }
    const writtenMtime = (await fh.getFile()).lastModified;
    return {
      ...rec,
      id: stripExt(rel),
      path: rel,
      folder: folderOfRel(rel),
      file: cleanFile(rec.file),
      mtime: writtenMtime,
      updatedAt: new Date(writtenMtime).toISOString(),
    };
  }
  private async writeTextAt(dir: FileSystemDirectoryHandle, name: string, text: string) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await (fh as any).createWritable();
    await w.write(text);
    await w.close();
  }
  private async readTextAt(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
    return (await (await dir.getFileHandle(name)).getFile()).text();
  }
  private async uniqueNameIn(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
    try {
      await dir.getFileHandle(name, { create: false });
      return name.replace(/\.grafcetio$/i, `-${Date.now()}.grafcetio`);
    } catch {
      return name;
    }
  }
  private async collectRel(h: FileSystemDirectoryHandle, prefix: string, depth: number, out: string[]) {
    // @ts-ignore async iterator
    for await (const entry of (h as any).values()) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (!entry.name.startsWith('.') && depth < 4) await this.collectRel(entry, rel, depth + 1, out);
      } else if (entry.name.toLowerCase().endsWith('.grafcetio')) {
        out.push(rel);
      }
    }
  }
  async remove(rec: DiagramRecord) {
    const rel = rec.path || `${rec.folder ? `${rec.folder}/` : ''}${slugify(rec.title)}.grafcetio`;
    try {
      const parts = rel.split('/');
      const name = parts.pop()!;
      const srcDir = await this.navigate(parts, false);
      const text = await this.readTextAt(srcDir, name);
      const trashDir = await this.navigate(['.grafcetmaker-trash', ...parts], true);
      const destName = await this.uniqueNameIn(trashDir, name);
      await this.writeTextAt(trashDir, destName, text);
      await srcDir.removeEntry(name);
    } catch {}
  }
  async listTrash(): Promise<TrashEntry[]> {
    try {
      const trash = await this.navigate(['.grafcetmaker-trash'], false);
      const out: string[] = [];
      await this.collectRel(trash, '', 0, out);
      return out.sort().map((p) => ({ name: p, path: p }));
    } catch {
      return [];
    }
  }
  async restoreTrash(entry: TrashEntry): Promise<boolean> {
    try {
      const parts = entry.path.split('/');
      const name = parts.pop()!;
      const srcDir = await this.navigate(['.grafcetmaker-trash', ...parts], false);
      const text = await this.readTextAt(srcDir, name);
      const destDir = await this.navigate(parts, true);
      const destName = await this.uniqueNameIn(destDir, name);
      await this.writeTextAt(destDir, destName, text);
      await srcDir.removeEntry(name);
      return true;
    } catch {
      return false;
    }
  }
  async purgeTrash(entry: TrashEntry): Promise<void> {
    try {
      const parts = entry.path.split('/');
      const name = parts.pop()!;
      const dir = await this.navigate(['.grafcetmaker-trash', ...parts], false);
      await dir.removeEntry(name);
    } catch {}
  }
  async backupFiles() {
    const rels: string[] = [];
    await this.collectRel(this.handle, '', 0, rels);
    const out: Array<{ name: string; data: string }> = [];
    for (const rel of rels) {
      try {
        const parts = rel.split('/');
        const name = parts.pop()!;
        const dir = parts.length ? await this.navigate(parts, false) : this.handle;
        out.push({ name: rel, data: await this.readTextAt(dir, name) });
      } catch {}
    }
    try {
      out.push({
        name: '.grafcetmaker-symbols.json',
        data: await this.readTextAt(this.handle, '.grafcetmaker-symbols.json'),
      });
    } catch {}
    return out;
  }
  async loadSymbols(): Promise<SymbolEntry[]> {
    try {
      const fh = await this.handle.getFileHandle('.grafcetmaker-symbols.json');
      const text = await (await fh.getFile()).text();
      const arr = JSON.parse(text);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  async saveSymbols(list: SymbolEntry[]) {
    const fh = await this.handle.getFileHandle('.grafcetmaker-symbols.json', { create: true });
    const w = await (fh as any).createWritable();
    await w.write(JSON.stringify(list, null, 2));
    await w.close();
  }
  private async historyHandle(title: string, create: boolean) {
    const root = await this.navigate(['.grafcetmaker-history'], create);
    return root.getDirectoryHandle(slugify(title), { create });
  }
  async listHistory(rec: DiagramRecord): Promise<VersionEntry[]> {
    try {
      const dir = await this.historyHandle(rec.title, false);
      const entries: VersionEntry[] = [];
      // @ts-ignore async iterator
      for await (const entry of (dir as any).values()) {
        if (entry.kind !== 'file') continue;
        try {
          const file = sanitizeImport(JSON.parse(await (await entry.getFile()).text()));
          const stamp = Number(entry.name.replace(/\.grafcetio$/i, ''));
          entries.push({ file, at: Number.isFinite(stamp) && stamp > 0 ? new Date(stamp).toISOString() : now() });
        } catch {}
      }
      return entries.sort((a, b) => b.at.localeCompare(a.at));
    } catch {
      return [];
    }
  }
  async addHistory(rec: DiagramRecord, file: GrafcetFile) {
    const dir = await this.historyHandle(rec.title, true);
    const fh = await dir.getFileHandle(`${Date.now()}.grafcetio`, { create: true });
    const w = await (fh as any).createWritable();
    await w.write(JSON.stringify(cleanFile(file), null, 2));
    await w.close();
    const names: string[] = [];
    // @ts-ignore async iterator
    for await (const entry of (dir as any).values()) if (entry.kind === 'file') names.push(entry.name);
    names.sort();
    for (const name of names.slice(0, Math.max(0, names.length - HISTORY_KEEP))) {
      await dir.removeEntry(name).catch(() => {});
    }
  }
  async chooseFolder() {
    return true;
  }
}

export function makeRecord(title?: string, folder?: string): DiagramRecord {
  const file = createEmptyDiagram(title);
  return {
    id: uid('local'),
    title: file.meta?.title || 'grafcet',
    file,
    updatedAt: now(),
    tags: [],
    folder: folder || '',
    versions: [],
  };
}

export function cloneRecordWithHistory(rec: DiagramRecord): DiagramRecord {
  const versions = [...(rec.versions || []), { file: cleanFile(rec.file), at: now() }].slice(-HISTORY_KEEP);
  return { ...rec, versions, updatedAt: now() };
}
