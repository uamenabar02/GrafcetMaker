import { describe, it, expect } from 'vitest';
import { compileDiagram, createInitialState, tick } from '../src/simulation/engine';
import {
  actionRowValue,
  activeActionOutputs,
  effectiveSimInputs,
} from '../src/simulation/actions';
import { TICK_SECONDS, type SimInputs } from '../src/simulation/state';

const step = (id: string, label: string, y: number, type = 'step') => ({
  id,
  type,
  position: { x: 400, y },
  data: { label },
  width: 60,
  height: 60,
});
const transition = (id: string, y: number, comment = '') => ({
  id,
  type: 'transition',
  position: { x: 400, y },
  data: { label: '1', comment },
  width: 84,
  height: 90,
});
const edge = (id: string, source: string, target: string) => ({
  id,
  source,
  target,
  sourceHandle: 'bottom',
  targetHandle: 'top',
  type: 'grafcet',
});

/** s0 --(uncond)--> s1 (action PP1=1, B1=1; outgoing transition after PP1) --> s2 */
const actionFile = {
  version: '1.0',
  meta: { title: 'ACTION VARS', tags: [] },
  nodes: [
    step('s0', '0', 100, 'initialStep'),
    transition('t0', 180),
    step('s1', '10', 280),
    transition('t1', 380, 'PP1'),
    step('s2', '20', 480),
    {
      id: 'a1',
      type: 'action',
      position: { x: 620, y: 280 },
      data: {
        label: 'SET OUTPUTS',
        actionType: 'continuous',
        actions: [
          { symbol: 'PP1', state: '1' },
          { symbol: 'B1', state: '1' },
        ],
      },
      width: 220,
      height: 92,
    },
  ],
  edges: [
    edge('e0', 's0', 't0'),
    edge('e1', 't0', 's1'),
    edge('e2', 's1', 't1'),
    edge('e3', 't1', 's2'),
    {
      id: 'e4',
      source: 's1',
      target: 'a1',
      sourceHandle: 'right',
      targetHandle: 'left',
      type: 'grafcet',
    },
  ],
};

describe('action row live values', () => {
  it('parses action states into live numeric values', () => {
    expect(actionRowValue('1')).toBe(1);
    expect(actionRowValue('0')).toBe(0);
    expect(actionRowValue('')).toBe(1);
    expect(actionRowValue('ON')).toBe(1);
    expect(actionRowValue('OFF')).toBe(0);
    expect(actionRowValue('TRUE')).toBe(1);
    expect(actionRowValue('FALSE')).toBe(0);
    expect(actionRowValue('OPEN')).toBe(1);
    expect(actionRowValue('42')).toBe(42);
    expect(actionRowValue('-2.5')).toBe(-2.5);
    expect(actionRowValue('> 0')).toBeUndefined();
  });

  it('active action rows drive their symbols; inactive actions drive nothing', () => {
    const compiled = compileDiagram(actionFile as any);
    const s0 = createInitialState(compiled);
    expect(activeActionOutputs(compiled.actions, s0)).toEqual({});

    const s1 = tick(s0, compiled, {}, TICK_SECONDS);
    expect([...s1.activeSteps]).toEqual(['s1']);
    expect(s1.actions.get('a1')?.on).toBe(true);
    expect(activeActionOutputs(compiled.actions, s1)).toEqual({ PP1: 1, B1: 1 });
  });

  it('effective inputs overlay action outputs over manual base values', () => {
    const base: SimInputs = { PP1: 0, C2: 1 };
    const outputs: SimInputs = { PP1: 1, B1: 1 };
    expect(effectiveSimInputs(base, outputs)).toEqual({ PP1: 1, C2: 1, B1: 1 });
    expect(effectiveSimInputs(base, outputs, new Set(['PP1']))).toEqual({
      PP1: 0,
      C2: 1,
      B1: 1,
    });
  });

  it('action-driven values feed the next transition; manual override still wins', () => {
    const compiled = compileDiagram(actionFile as any);
    const base: SimInputs = {};
    const overrides = new Set<string>();

    // Tick 1: unconditional transition enters s1, action turns on and outputs PP1=1/B1=1.
    let state = createInitialState(compiled);
    let live = effectiveSimInputs(base, activeActionOutputs(compiled.actions, state), overrides);
    state = tick(state, compiled, live, TICK_SECONDS);
    live = effectiveSimInputs(base, activeActionOutputs(compiled.actions, state), overrides);
    expect([...state.activeSteps]).toEqual(['s1']);
    expect(live).toEqual({ PP1: 1, B1: 1 });

    // Tick 2: the generated PP1 value fires s1 -> s2 because tick uses live inputs.
    state = tick(state, compiled, live, TICK_SECONDS);
    expect([...state.activeSteps]).toEqual(['s2']);
    expect(activeActionOutputs(compiled.actions, state)).toEqual({});

    // Manual override: editing PP1 keeps it at 0 while active, so t1 stays blocked.
    const manualBase: SimInputs = { PP1: 0 };
    const manualOverrides = new Set(['PP1']);
    let s = createInitialState(compiled);
    let m = effectiveSimInputs(manualBase, activeActionOutputs(compiled.actions, s), manualOverrides);
    s = tick(s, compiled, m, TICK_SECONDS);
    m = effectiveSimInputs(manualBase, activeActionOutputs(compiled.actions, s), manualOverrides);
    expect([...s.activeSteps]).toEqual(['s1']);
    expect(s.actions.get('a1')?.on).toBe(true);
    expect(m).toEqual({ PP1: 0, B1: 1 });
    s = tick(s, compiled, m, TICK_SECONDS);
    expect([...s.activeSteps]).toEqual(['s1']);
  });
});
