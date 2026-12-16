import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeImport, defaultExportSettings } from '../src/domain/model';
import { renderSvg } from '../src/export/renderSvg';
import { computeTiles, pdfTileCount } from '../src/export/exporters';

const load = (name: string) =>
  sanitizeImport(JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', name), 'utf8')));

describe('renderSvg', () => {
  it('renders steps, actions and transitions from a real file', () => {
    const file = load('sample-basic.grafcetio');
    const svg = renderSvg(file);
    expect(svg).toContain('<svg');
    expect(svg).toContain('CHECK PART PRESENCE');
    expect(svg).toContain('gm-arrow');
    expect(svg).toContain('viewBox=');
  });
  it('draws jump symbols on the +30 spine', () => {
    const file: any = {
      version: '1.0',
      createdWith: 'test',
      createdAt: '',
      counter: 3,
      nodes: [
        { id: 's1', type: 'step', position: { x: 400, y: 100 }, data: { label: '10' } },
        { id: 'j1', type: 'endLoop', position: { x: 400, y: 300 }, data: { label: '', marker: 'END' } },
      ],
      edges: [
        { id: 'e1', source: 's1', target: 'j1', sourceHandle: 'bottom', targetHandle: 'top', type: 'defaultEdge' },
      ],
    };
    const svg = renderSvg(file);
    // vertical spine at x=430 (step centre) down to the jump node
    expect(svg).toContain('x1="430"');
    expect(svg).toContain('END');
  });

  it('escapes label text', () => {
    const file = load('sample-basic.grafcetio');
    const svg = renderSvg(file);
    expect(svg).not.toContain('<script');
  });
});

describe('computeTiles', () => {
  it('single tile when content fits', () => {
    const t = computeTiles(400, 700, 538, 785, 28);
    expect(t).toMatchObject({ cols: 1, rows: 1 });
  });
  it('multiplies with overlap step', () => {
    const t = computeTiles(1200, 800, 538, 785, 28);
    expect(t.cols).toBe(3);
    expect(t.rows).toBe(2);
    expect(t.stepX).toBe(510);
  });
});

describe('pdfTileCount', () => {
  const file = load('sample-divergence.grafcetio');
  it('is 1 when multipage is off', () => {
    expect(pdfTileCount(file, defaultExportSettings())).toBe(1);
  });
  it('is > 1 for a large diagram at 100% on A4', () => {
    const s = { ...defaultExportSettings(), multipage: true, overlapMm: 10 };
    expect(pdfTileCount(file, s)).toBeGreaterThan(1);
  });
});
