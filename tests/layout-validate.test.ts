import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeImport, isActionType, isStepType } from '../src/domain/model';
import { layoutDiagram, validateDiagram } from '../src/domain/validate';

const files = readdirSync(join(process.cwd(), 'tests', 'fixtures')).filter((f) => f.endsWith('.grafcetio'));
const load = (name: string) =>
  sanitizeImport(JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', name), 'utf8')));

describe('validateDiagram', () => {
  for (const f of files) {
    it(`runs on ${f}`, () => {
      const issues = validateDiagram(load(f));
      expect(Array.isArray(issues)).toBe(true);
      for (const i of issues) expect(i.nodeId).toBeTruthy();
    });
  }
  it('does not flag a transition whose top is touched by an upward edge', () => {
    const file = sanitizeImport({
      version: '1.0',
      createdWith: 'test',
      createdAt: '',
      counter: 4,
      nodes: [
        { id: 's1', type: 'step', position: { x: 400, y: 100 }, data: { label: '210' } },
        { id: 't213', type: 'transition', position: { x: 400, y: 300 }, data: { label: '213', comment: '' } },
        { id: 's2', type: 'step', position: { x: 400, y: 500 }, data: { label: '220' } },
      ],
      edges: [
        { id: 'e1', source: 't213', sourceHandle: 'top', target: 's1', targetHandle: 'bottom', type: 'grafcet' },
        { id: 'e2', source: 't213', sourceHandle: 'bottom', target: 's2', targetHandle: 'top', type: 'grafcet' },
      ],
    });
    const issues = validateDiagram(file);
    const bad = issues.filter(
      (i) => i.code === 'missingAbove' && i.label === '213',
    );
    expect(bad).toHaveLength(0);
  });
});

describe('layoutDiagram', () => {
  for (const f of files) {
    it(`preserves counts and produces sane handles for ${f}`, () => {
      const file = load(f);
      const laid = layoutDiagram(file);
      expect(laid.nodes.length).toBe(file.nodes.length);
      expect(laid.edges.length).toBe(file.edges.length);
      for (const e of laid.edges) {
        for (const h of [e.sourceHandle, e.targetHandle]) {
          const m = h ? /^(?:source|handle)-(-?\d+)$/.exec(h) : null;
          if (m) expect(Number(m[1])).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it(`aligns action box centres with step centres for ${f}`, () => {
      const file = load(f);
      const laid = layoutDiagram(file);
      const byId = new Map(laid.nodes.map((n) => [n.id, n]));
      const origById = new Map(file.nodes.map((n) => [n.id, n]));
      let checked = 0;
      for (const e of laid.edges) {
        const s = byId.get(e.source);
        const t = byId.get(e.target);
        if (!s || !t || !isStepType(s.type) || !isActionType(t.type)) continue;
        const stepCy = s.position.y + 30;
        const actionBoxCy = t.position.y + 60;
        expect(Math.abs(stepCy - actionBoxCy)).toBeLessThanOrEqual(1);
        checked++;
      }
      const expected = file.edges.filter((e) => {
        const s = origById.get(e.source);
        const t = origById.get(e.target);
        return s && t && isStepType(s.type) && isActionType(t.type);
      }).length;
      expect(checked).toBe(expected);
      if (expected > 0) expect(checked).toBeGreaterThan(0);
    });
  }
});

describe('validateDiagram extended rules (synthetic)', () => {
  const N = (id: string, type: string, label = '', extra: any = {}) => ({
    id,
    type,
    position: { x: 0, y: 0 },
    data: { label, ...extra },
  });
  const E = (id: string, source: string, target: string, sh = 'bottom', th = 'top') => ({
    id,
    source,
    target,
    sourceHandle: sh,
    targetHandle: th,
    type: 'defaultEdge',
  });
  const F = (nodes: any[], edges: any[]) =>
    ({ version: '1.0', createdWith: 'test', createdAt: '', counter: 99, nodes, edges }) as any;
  const has = (issues: any[], code: string, label?: string) =>
    issues.some((i) => i.code === code && (label === undefined || i.label === label));

  it('flags unreachable steps', () => {
    const f = F(
      [N('i0', 'initialStep', '0'), N('t1', 'transition', '1'), N('s10', 'step', '10'), N('s99', 'step', '99')],
      [E('e1', 'i0', 't1'), E('e2', 't1', 's10')],
    );
    const issues = validateDiagram(f);
    expect(has(issues, 'unreachable', '99')).toBe(true);
    expect(has(issues, 'unreachable', '10')).toBe(false);
  });

  it('flags multiple initials, empty and malformed conditions', () => {
    const f = F(
      [N('i0', 'initialStep', '0'), N('i1', 'initialStep', '0'), N('t1', 'transition', ''), N('t2', 'transition', '(A + B')],
      [E('e1', 'i0', 't1'), E('e2', 't2', 'i0', 'top', 'bottom')],
    );
    const issues = validateDiagram(f);
    expect(has(issues, 'multipleInitial')).toBe(true);
    expect(issues.some((i) => i.code === 'emptyCondition')).toBe(true);
    expect(issues.some((i) => i.code === 'badCondition')).toBe(true);
  });

  it('flags duplicate conditions from the same predecessor', () => {
    const f = F(
      [N('i0', 'initialStep', '0'), N('s10', 'step', '10'), N('ta', 'transition', 'X'), N('tb', 'transition', ' x ')],
      [E('e1', 'i0', 's10', 'bottom', 'top'), E('e2', 's10', 'ta'), E('e3', 's10', 'tb')],
    );
    // s10 needs a top connection target; add transition above it properly:
    f.edges.push(E('e0', 'i0', 's10', 'bottom', 'top'));
    const issues = validateDiagram(f);
    expect(issues.some((i) => i.code === 'duplicateCondition')).toBe(true);
  });

  it('flags unpaired jumps, macro without E/S and unknown forced targets', () => {
    const f = F(
      [
        N('i0', 'initialStep', '0'),
        N('en1', 'endLoop', '', { marker: 'A' }),
        N('m1', 'macroStep', 'M5'),
        N('fc1', 'forcedCommand', 'G9 {4}'),
      ],
      [],
    );
    const issues = validateDiagram(f);
    expect(has(issues, 'unpairedJump', 'A')).toBe(true);
    expect(issues.some((i) => i.code === 'macroMissingES')).toBe(true);
    expect(issues.some((i) => i.code === 'forcedUnknown')).toBe(true);
  });
});
