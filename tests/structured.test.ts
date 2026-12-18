import { describe, it, expect } from 'vitest';
import {
  actionRowTerm,
  actionsToText,
  conditionRowTerm,
  conditionsToText,
  type ActionRow,
  type ConditionRow,
} from '../src/domain/structured';
import { collectInputs, evalCond, parseCondition } from '../src/simulation/conditions';
import { compileDiagram, createInitialState, tick } from '../src/simulation/engine';
import { TICK_SECONDS } from '../src/simulation/state';
import { cleanFile } from '../src/domain/model';

describe('structured condition rows', () => {
  it('formats a symbol/state term', () => {
    expect(conditionRowTerm({ symbol: 'PD1', state: '1' })).toBe('PD1 = 1');
    expect(conditionRowTerm({ symbol: 'X1', state: '> 50' })).toBe('X1 > 50');
    expect(conditionRowTerm({ symbol: 'C2', state: 'OPEN' })).toBe('C2 = OPEN');
    expect(conditionRowTerm({ symbol: 'B1', state: '↑' })).toBe('B1 ↑');
    expect(conditionRowTerm({ symbol: 'B1', state: '' })).toBe('B1');
    expect(conditionRowTerm({ symbol: '  ', state: '1' })).toBe('');
  });

  it('joins rows with AND by default and OR when selected', () => {
    const rows: ConditionRow[] = [
      { symbol: 'C1', state: '1' },
      { symbol: 'C2', state: '0' },
      { symbol: 'C3', state: '1', op: 'OR' },
    ];
    expect(conditionsToText(rows)).toBe('C1 = 1 AND C2 = 0 OR C3 = 1');
  });

  it('skips empty rows and returns empty string when nothing is set', () => {
    expect(conditionsToText([{ symbol: '', state: '1' }])).toBe('');
    expect(conditionsToText([])).toBe('');
    expect(conditionsToText(null)).toBe('');
  });

  it('generated text parses and evaluates as a condition', () => {
    const text = conditionsToText([
      { symbol: 'PP1', state: '1' },
      { symbol: 'C2', state: '1', op: 'OR' },
    ]);
    expect(text).toBe('PP1 = 1 OR C2 = 1');
    const c = parseCondition(text);
    expect(evalCond(c, { PP1: 0, C2: 0 })).toBe(false);
    expect(evalCond(c, { PP1: 1, C2: 0 })).toBe(true);
    expect(evalCond(c, { PP1: 0, C2: 1 })).toBe(true);
    const meta = collectInputs(c);
    expect(meta.get('PP1')).toBe(true);
    expect(meta.get('C2')).toBe(true);
  });

  it('AND rows require both states', () => {
    const c = parseCondition(conditionsToText([{ symbol: 'C1', state: '1' }, { symbol: 'C2', state: '0' }]));
    expect(evalCond(c, { C1: 1, C2: 0 })).toBe(true);
    expect(evalCond(c, { C1: 1, C2: 1 })).toBe(false);
    expect(evalCond(c, { C1: 0, C2: 0 })).toBe(false);
  });

  it('natural-language state keeps the symbol as a truthy gate', () => {
    const c = parseCondition(conditionsToText([{ symbol: 'C4', state: 'OPEN' }]));
    expect(evalCond(c, { C4: 1 })).toBe(true);
    expect(evalCond(c, { C4: 0 })).toBe(false);
  });
});

describe('structured action rows', () => {
  it('formats symbol/state terms and joins them', () => {
    expect(actionRowTerm({ symbol: 'C4', state: 'OPEN' })).toBe('C4 = OPEN');
    expect(actionRowTerm({ symbol: 'OUT1', state: '' })).toBe('OUT1');
    const rows: ActionRow[] = [
      { symbol: 'C4', state: 'OPEN' },
      { symbol: 'OUT1', state: '1' },
    ];
    expect(actionsToText(rows)).toBe('C4 = OPEN; OUT1 = 1');
    expect(actionsToText([{ symbol: ' ', state: '1' }])).toBe('');
    expect(actionsToText([])).toBe('');
  });
});

describe('structured rows in diagrams', () => {
  it('cleanFile keeps conditions/actions arrays and generated text intact', () => {
    const file: any = {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 3,
      nodes: [
        {
          id: 't1',
          type: 'transition',
          position: { x: 0, y: 0 },
          data: {
            label: '10',
            comment: 'PP1 = 1',
            conditions: [{ symbol: 'PP1', state: '1', op: 'AND' }],
          },
        },
        {
          id: 'a1',
          type: 'action',
          position: { x: 0, y: 100 },
          data: { label: 'MOTOR = 1', actions: [{ symbol: 'MOTOR', state: '1' }] },
        },
      ],
      edges: [],
    };
    const cleaned = cleanFile(file);
    expect((cleaned.nodes[0].data as any).conditions).toEqual([{ symbol: 'PP1', state: '1', op: 'AND' }]);
    expect((cleaned.nodes[1].data as any).actions).toEqual([{ symbol: 'MOTOR', state: '1' }]);
  });

  it('compiled transition evaluates the generated condition text', () => {
    const file: any = {
      version: '1.0',
      createdWith: 'GrafcetMaker',
      createdAt: '2026-01-01T00:00:00.000Z',
      counter: 3,
      nodes: [
        { id: 's0', type: 'initialStep', position: { x: 0, y: 0 }, data: { label: '0' } },
        {
          id: 't1',
          type: 'transition',
          position: { x: 0, y: 100 },
          data: {
            label: '10',
            comment: conditionsToText([
              { symbol: 'PP1', state: '1' },
              { symbol: 'C2', state: '1', op: 'OR' },
            ]),
            conditions: [
              { symbol: 'PP1', state: '1', op: 'AND' },
              { symbol: 'C2', state: '1', op: 'OR' },
            ],
          },
        },
        { id: 's1', type: 'step', position: { x: 0, y: 200 }, data: { label: '10' } },
      ],
      edges: [
        { id: 'e1', source: 's0', target: 't1', sourceHandle: 'bottom', targetHandle: 'top' },
        { id: 'e2', source: 't1', target: 's1', sourceHandle: 'bottom', targetHandle: 'top' },
      ],
    };
    const compiled = compileDiagram(file);
    let st = createInitialState(compiled);
    st = tick(st, compiled, { PP1: 0, C2: 0 }, TICK_SECONDS);
    expect([...st.activeSteps]).toEqual(['s0']);
    st = tick(st, compiled, { PP1: 0, C2: 1 }, TICK_SECONDS);
    expect([...st.activeSteps]).toEqual(['s1']);
  });
});
