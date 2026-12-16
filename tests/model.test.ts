import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  cleanFile,
  createEmptyDiagram,
  sanitizeImport,
  slugify,
} from '../src/domain/model';

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', name), 'utf8'));

describe('slugify', () => {
  it('normalizes names like grafcet.io filenames', () => {
    expect(slugify('My Machine - Station 1, Pick & Place')).toBe('my-machine-station-1-pick-place');
    expect(slugify('  Título con ñ  ')).toBe('titulo-con-n');
    expect(slugify('')).toBe('grafcet');
  });
});

describe('sanitizeImport (committed synthetic fixtures)', () => {
  const files = readdirSync(join(process.cwd(), 'tests', 'fixtures')).filter((f) => f.endsWith('.grafcetio'));
  it('finds the fixture files (grafcet.io exports + GrafcetMaker round-trip)', () => {
    expect(files.length).toBeGreaterThanOrEqual(3);
  });
  for (const f of files) {
    it(`imports ${f} losslessly`, () => {
      const raw = fixture(f);
      const file = sanitizeImport(raw);
      expect(file.nodes.length).toBe(raw.nodes.length);
      expect(file.edges.length).toBe(raw.edges.length);
      // grafcet.io exports carry top-level `name`; GrafcetMaker exports carry meta.title;
      // files with neither keep an empty title (caller derives it from the filename).
      const expectedTitle = raw.name ?? raw.meta?.title;
      if (expectedTitle) expect(file.meta?.title).toBe(expectedTitle);
      else expect(file.meta?.title ?? '').toBe('');
      const ids = new Set(file.nodes.map((n) => n.id));
      for (const e of file.edges) {
        expect(ids.has(e.source)).toBe(true);
        expect(ids.has(e.target)).toBe(true);
      }
    });
  }
});

describe('sanitizeImport title handling', () => {
  it('keeps top-level grafcet.io name as title', () => {
    expect(sanitizeImport({ name: 'My Diagram', nodes: [], edges: [] }).meta?.title).toBe('My Diagram');
  });
  it('leaves title empty when the file carries none (filename is used by callers)', () => {
    expect(sanitizeImport({ nodes: [], edges: [] }).meta?.title ?? '').toBe('');
  });
  it('is deterministic across repeated imports of the same file', () => {
    const a = sanitizeImport({ nodes: [], edges: [] }).meta?.title;
    const b = sanitizeImport({ nodes: [], edges: [] }).meta?.title;
    expect(a).toBe(b);
  });
});

describe('cleanFile', () => {
  it('strips React Flow runtime props but keeps bend', () => {
    const dirty: any = {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 3,
      nodes: [
        { id: 's1', type: 'step', position: { x: 10.6, y: 20.2 }, data: { label: '1' }, selected: true, dragging: false },
      ],
      edges: [
        { id: 'e1', source: 's1', target: 's1', sourceHandle: 'bottom', targetHandle: 'top', type: 'grafcet', selected: true, data: { bend: 1.3 } },
      ],
    };
    const clean = cleanFile(dirty);
    expect(clean.nodes[0].position).toEqual({ x: 11, y: 20 });
    expect((clean.nodes[0] as any).selected).toBeUndefined();
    expect((clean.edges[0] as any).selected).toBeUndefined();
    expect(clean.edges[0].data?.bend).toBe(1.3);
  });
});

describe('createEmptyDiagram', () => {
  it('seeds initial step + always-true transition', () => {
    const f = createEmptyDiagram('demo');
    expect(f.meta?.title).toBe('demo');
    expect(f.nodes.map((n) => n.type)).toEqual(['initialStep', 'transition']);
    expect(f.edges).toHaveLength(1);
  });
});
