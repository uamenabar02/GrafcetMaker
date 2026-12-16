import { describe, it, expect, beforeEach } from 'vitest';
import { ElectronRepository, SaveConflictError } from '../src/storage/repository';
import { createEmptyDiagram } from '../src/domain/model';

// In-memory fake of the Electron filesystem IPC surface.
function installMockApi() {
  const files = new Map<string, string>();
  const mtimes = new Map<string, number>();
  let clock = 1000;
  const api = {
    listGrafcetFiles: async (dir: string) =>
      [...files.keys()].filter(
        (p) => p.startsWith(dir) && !p.slice(dir.length).split(/[\\/]/).some((s) => s.startsWith('.')),
      ),
    readTextFile: async (p: string) => {
      if (!files.has(p)) throw new Error(`ENOENT ${p}`);
      return files.get(p)!;
    },
    writeTextFile: async (p: string, c: string) => {
      files.set(p, c);
      mtimes.set(p, ++clock);
    },
    deleteFile: async (p: string) => {
      files.delete(p);
      mtimes.delete(p);
    },
    statFile: async (p: string) =>
      files.has(p) ? { mtimeMs: mtimes.get(p)!, size: files.get(p)!.length } : null,
    moveFile: async (s: string, d: string) => {
      if (!files.has(s)) throw new Error(`ENOENT ${s}`);
      files.set(d, files.get(s)!);
      mtimes.set(d, mtimes.get(s)!);
      files.delete(s);
      mtimes.delete(s);
    },
  };
  (globalThis as any).window = { grafcetDesktop: api };
  return { files, mtimes, setClock: (n: number) => { clock = n; } };
}

const DIR = 'C:\\lib';
const PATH = 'C:\\lib\\conflict-test.grafcetio';

function seed(files: Map<string, string>, mtimes: Map<string, number>, mtime = 1000) {
  const file = createEmptyDiagram('Conflict Test');
  files.set(PATH, JSON.stringify(file, null, 2));
  mtimes.set(PATH, mtime); // epoch ms — small values keep ISO strings deterministic enough
}

describe('ElectronRepository mtime + conflict handling', () => {
  let ctx: ReturnType<typeof installMockApi>;
  let repo: ElectronRepository;
  beforeEach(() => {
    ctx = installMockApi();
    repo = new ElectronRepository(DIR);
  });

  it('list() derives title from filename and updatedAt from real mtime', async () => {
    seed(ctx.files, ctx.mtimes, 1700000000000);
    const list = await repo.list();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('Conflict Test');
    expect(list[0].mtime).toBe(1700000000000);
    expect(list[0].updatedAt).toBe(new Date(1700000000000).toISOString());
  });

  it('save() throws SaveConflictError when the file changed on disk; force overwrites', async () => {
    seed(ctx.files, ctx.mtimes, 1000);
    const [rec] = await repo.list();
    // external edit bumps mtime
    ctx.files.set(PATH, '{"external":true}');
    ctx.mtimes.set(PATH, 2000);
    await expect(repo.save(rec)).rejects.toBeInstanceOf(SaveConflictError);
    await expect(repo.save(rec)).rejects.toMatchObject({ code: 'GM_CONFLICT' });
    const saved = await repo.save(rec, { force: true });
    expect(ctx.files.get(PATH)).toContain('"Conflict Test"');
    expect(saved.mtime).toBeGreaterThan(1000);
  });

  it('save() returns the new mtime so the next save does not false-conflict', async () => {
    seed(ctx.files, ctx.mtimes, 1000);
    const [rec] = await repo.list();
    const saved1 = await repo.save(rec);
    const saved2 = await repo.save(saved1); // would throw if mtime were stale
    expect(saved2.mtime).toBeGreaterThan(saved1.mtime!);
  });

  it('remove() moves to trash; listTrash/restoreTrash round-trip; purge deletes', async () => {
    seed(ctx.files, ctx.mtimes, 1000);
    const [rec] = await repo.list();
    await repo.remove(rec);
    expect(ctx.files.has(PATH)).toBe(false);
    expect([...ctx.files.keys()].some((p) => p.includes('.grafcetmaker-trash'))).toBe(true);
    expect(await repo.list()).toHaveLength(0); // trash excluded from library scan

    const trash = await repo.listTrash!();
    expect(trash).toHaveLength(1);
    expect(trash[0].name).toBe('conflict-test.grafcetio');

    await repo.restoreTrash!(trash[0]);
    expect(ctx.files.has(PATH)).toBe(true);
    expect(await repo.listTrash!()).toHaveLength(0);
    expect(await repo.list()).toHaveLength(1);

    // trash again, then purge permanently
    const [rec2] = await repo.list();
    await repo.remove(rec2);
    const [entry] = await repo.listTrash!();
    await repo.purgeTrash!(entry);
    expect(ctx.files.size).toBe(0);
  });

  it('backupFiles() includes diagrams and the symbols file', async () => {
    seed(ctx.files, ctx.mtimes, 1000);
    ctx.files.set('C:\\lib\\.grafcetmaker-symbols.json', '[{"name":"PP1"}]');
    ctx.mtimes.set('C:\\lib\\.grafcetmaker-symbols.json', 1000);
    const files = await repo.backupFiles!();
    expect(files.map((f) => f.name).sort()).toEqual(['.grafcetmaker-symbols.json', 'conflict-test.grafcetio']);
    expect(files.find((f) => f.name.endsWith('.grafcetio'))!.data).toContain('Conflict Test');
  });
});
