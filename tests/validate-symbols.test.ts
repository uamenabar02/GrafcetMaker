import { describe, it, expect } from 'vitest';
import { validateDiagram, extractIdentifiers } from '../src/domain/validate';
import { createEmptyDiagram, sanitizeImport, type GrafcetFile, type SymbolEntry } from '../src/domain/model';

const sym = (name: string, address: string): SymbolEntry => ({ name, description: '', address, kind: 'input' });

function makeFile(symbols: SymbolEntry[], condLabel: string, extraNodes: any[] = [], extraEdges: any[] = []): GrafcetFile {
  const f = createEmptyDiagram('PLC Test');
  f.meta = { ...(f.meta || {}), symbols };
  f.nodes = [
    { id: 's0', type: 'initialStep', position: { x: 200, y: 80 }, data: { label: '0' } },
    { id: 't1', type: 'transition', position: { x: 200, y: 200 }, data: { label: condLabel, comment: '' } },
    { id: 's1', type: 'step', position: { x: 200, y: 320 }, data: { label: '10' } },
    ...extraNodes,
  ] as GrafcetFile['nodes'];
  f.edges = [
    { id: 'e1', source: 's0', sourceHandle: 'bottom', target: 't1', targetHandle: 'top', type: 'grafcet' },
    { id: 'e2', source: 't1', sourceHandle: 'bottom', target: 's1', targetHandle: 'top', type: 'grafcet' },
    ...extraEdges,
  ] as GrafcetFile['edges'];
  return f;
}

describe('extractIdentifiers', () => {
  it('keeps symbol-shaped tokens, drops words/keywords/functions', () => {
    const ids = extractIdentifiers('NO PP1 OR (PD1 AND MOVE_DONE) AND C2 - VERTICAL IS UP AND ABS(X1)');
    expect(ids).toEqual(expect.arrayContaining(['PP1', 'PD1', 'MOVE_DONE', 'C2']));
    for (const w of ['VERTICAL', 'IS', 'UP', 'ABS', 'X1']) expect(ids).not.toContain(w);
  });
});

describe('sanitizeImport symbol preservation', () => {
  it('keeps meta.symbols (sanitized) and pinned when loading from disk', () => {
    const f = sanitizeImport({
      nodes: [],
      edges: [],
      meta: {
        title: 'X',
        pinned: true,
        symbols: [
          { name: 'Start_PB', address: '%I0.0', kind: 'input', dataType: 'Bool' },
          { name: 'Bad_Kind', kind: 'nope' },
          { nope: 1 },
          'junk',
        ],
      },
    });
    expect(f.meta?.pinned).toBe(true);
    expect(f.meta?.symbols).toHaveLength(2);
    expect(f.meta?.symbols?.[0]).toMatchObject({ name: 'Start_PB', address: '%I0.0', kind: 'input', dataType: 'Bool' });
    expect(f.meta?.symbols?.[1].kind).toBe('variable');
  });
});

describe('PLC symbol consistency rules', () => {
  it('flags undefined signals in a formal condition', () => {
    const f = makeFile([sym('Start_PB', '%I0.0')], 'Start_PB AND Undefined_Sig');
    const issues = validateDiagram(f);
    expect(issues.some((i) => i.code === 'undefinedSymbol' && i.label === 'UNDEFINED_SIG')).toBe(true);
  });

  it('does not flag descriptive natural-language receptivities', () => {
    const f = makeFile([sym('PP1', '%I0.0')], 'C2 - VERTICAL IS UP');
    expect(validateDiagram(f).some((i) => i.code === 'undefinedSymbol')).toBe(false);
  });

  it('flags a lone unknown identifier (single-signal condition)', () => {
    const f = makeFile([sym('PP1', '%I0.0')], 'PP9');
    expect(validateDiagram(f).some((i) => i.code === 'undefinedSymbol' && i.label === 'PP9')).toBe(true);
  });

  it('flags X-references to nonexistent steps only', () => {
    const bad = makeFile([sym('Start_PB', '%I0.0')], 'Start_PB AND X99');
    expect(validateDiagram(bad).some((i) => i.code === 'badStepRef' && i.label === 'X99')).toBe(true);
    const ok = makeFile([sym('Start_PB', '%I0.0')], 'Start_PB AND X10');
    expect(validateDiagram(ok).some((i) => i.code === 'badStepRef')).toBe(false);
  });

  it('flags unused symbols and duplicate addresses', () => {
    const f = makeFile(
      [sym('Start_PB', '%I0.0'), sym('Unused_Sym', '%I0.1'), sym('Dup_A', '%I0.2'), sym('Dup_B', '%I0.2')],
      'Start_PB AND Dup_A',
    );
    const issues = validateDiagram(f);
    expect(issues.some((i) => i.code === 'unusedSymbol' && i.label === 'Unused_Sym')).toBe(true);
    expect(issues.some((i) => i.code === 'duplicateAddress' && (i.label || '').includes('%I0.2'))).toBe(true);
  });

  it('flags malformed delayed-action times, accepts T# syntax', () => {
    const bad = makeFile([sym('Start_PB', '%I0.0')], 'Start_PB', [
      { id: 'a1', type: 'action', position: { x: 400, y: 320 }, data: { label: 'Motor', actionType: 'delayed', time: 'abc', condition: '' } },
    ], [
      { id: 'e3', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
    ]);
    expect(validateDiagram(bad).some((i) => i.code === 'badActionTime')).toBe(true);

    const ok = makeFile([sym('Start_PB', '%I0.0')], 'Start_PB', [
      { id: 'a1', type: 'action', position: { x: 400, y: 320 }, data: { label: 'Motor', actionType: 'delayed', time: 'T#2s', condition: '' } },
    ], [
      { id: 'e3', source: 's1', sourceHandle: 'right', target: 'a1', targetHandle: 'left', type: 'grafcet' },
    ]);
    expect(validateDiagram(ok).some((i) => i.code === 'badActionTime')).toBe(false);
  });

  it('skips symbol checks entirely without an I/O table', () => {
    const f = makeFile([], 'PP9 AND X99');
    const issues = validateDiagram(f);
    expect(issues.some((i) => i.code === 'undefinedSymbol' || i.code === 'badStepRef')).toBe(false);
  });
});
