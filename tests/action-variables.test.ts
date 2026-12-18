import { describe, it, expect } from 'vitest';
import { compileDiagram, createInitialState, tick } from '../src/simulation/engine';
import {
  actionRowValue,
  activeActionOutputs,
  drivenSimValues,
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
const actionEdge = (id: string, source: string, target: string) => ({
  id,
  source,
  target,
  sourceHandle: 'right',
  targetHandle: 'left',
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
    actionEdge('e4', 's1', 'a1'),
  ],
};

/** s0 --(uncond)--> s1 [action] --(B1)--> s2. Leaving s1 requires B1=1. */
const actionDiagram = (
  actionType: string,
  extra: Record<string, any> = {},
  row: { symbol: string; state: string } = { symbol: 'PP1', state: '1' },
) => ({
  version: '1.0',
  meta: { title: `ACTION ${actionType.toUpperCase()}`, tags: [] },
  nodes: [
    step('s0', '0', 100, 'initialStep'),
    transition('t0', 180),
    step('s1', '10', 280),
    transition('t1', 380, 'B1'),
    step('s2', '20', 480),
    {
      id: 'a0',
      type: 'action',
      position: { x: 620, y: 280 },
      data: { label: `DO ${actionType}`, actionType, actions: [row], ...extra },
      width: 220,
      height: 92,
    },
  ],
  edges: [
    edge('e0', 's0', 't0'),
    edge('e1', 't0', 's1'),
    edge('e2', 's1', 't1'),
    edge('e3', 't1', 's2'),
    actionEdge('e4', 's1', 'a0'),
  ],
});

/** s0 -> s1 [set PP1=1] -> s2 [reset PP1=0] -> s3, one transition per tick. */
const storedPair = () => ({
  version: '1.0',
  meta: { title: 'STORED PAIR', tags: [] },
  nodes: [
    step('s0', '0', 100, 'initialStep'),
    transition('t0', 180),
    step('s1', '10', 280),
    transition('t1', 380),
    step('s2', '20', 480),
    transition('t2', 580),
    step('s3', '30', 680),
    {
      id: 'aSet',
      type: 'action',
      position: { x: 620, y: 280 },
      data: { label: 'SET PP1', actionType: 'set', actions: [{ symbol: 'PP1', state: '1' }] },
      width: 220,
      height: 92,
    },
    {
      id: 'aReset',
      type: 'action',
      position: { x: 620, y: 480 },
      data: { label: 'RESET PP1', actionType: 'reset', actions: [{ symbol: 'PP1', state: '0' }] },
      width: 220,
      height: 92,
    },
  ],
  edges: [
    edge('e0', 's0', 't0'),
    edge('e1', 't0', 's1'),
    edge('e2', 's1', 't1'),
    edge('e3', 't1', 's2'),
    edge('e4', 's2', 't2'),
    edge('e5', 't2', 's3'),
    actionEdge('e6', 's1', 'aSet'),
    actionEdge('e7', 's2', 'aReset'),
  ],
});

/** Run `n` ticks feeding each render's effective live inputs back in. */
function runLive(file: any, base: SimInputs, n: number) {
  const compiled = compileDiagram(file);
  let state = createInitialState(compiled);
  let live = effectiveSimInputs(base, drivenSimValues(compiled.actions, state));
  const trace: Array<{ live: SimInputs; outputs: SimInputs; on: boolean }> = [];
  for (let i = 0; i < n; i++) {
    state = tick(state, compiled, live, TICK_SECONDS);
    const outputs = drivenSimValues(compiled.actions, state);
    live = effectiveSimInputs(base, outputs);
    trace.push({ live, outputs, on: !!state.actions.get('a0')?.on });
  }
  return { compiled, state, live, trace };
}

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

  it('continuous action drives its live value only while the step is active', () => {
    const staying = runLive(actionDiagram('continuous'), {}, 2);
    expect(staying.trace[0].live).toEqual({ PP1: 1 });
    expect(staying.trace[1].live).toEqual({ PP1: 1 });

    const leaving = runLive(actionDiagram('continuous'), { B1: 1, PP1: 0 }, 2);
    expect(leaving.trace[0].live).toEqual({ B1: 1, PP1: 1 });
    expect(leaving.trace[1].live).toEqual({ B1: 1, PP1: 0 });
    expect([...leaving.state.activeSteps]).toEqual(['s2']);
  });

  it('pulse action drives its live value for one tick on activation only', () => {
    const { trace } = runLive(actionDiagram('pulse'), {}, 3);
    expect(trace[0].live).toEqual({ PP1: 1 });
    expect(trace[0].on).toBe(true);
    expect(trace[1].live).toEqual({});
    expect(trace[1].on).toBe(false);
    expect(trace[2].live).toEqual({});
  });

  it('delayed action drives its live value only after its delay', () => {
    const { trace } = runLive(actionDiagram('delayed', { time: '1s' }), {}, 12);
    expect(trace[0].live).toEqual({});
    expect(trace[9].live).toEqual({}); // 0.9 s
    expect(trace[10].live).toEqual({ PP1: 1 }); // 1.0 s
    expect(trace[11].live).toEqual({ PP1: 1 });
  });

  it('limited action stops driving its live value after its duration', () => {
    const { trace } = runLive(actionDiagram('limited', { time: '1s' }), {}, 12);
    expect(trace[0].live).toEqual({ PP1: 1 });
    expect(trace[9].live).toEqual({ PP1: 1 }); // 0.9 s
    expect(trace[10].live).toEqual({}); // 1.0 s expired
    expect(trace[11].live).toEqual({});
  });

  it('conditional action drives its live value only when its condition is true', () => {
    const off = runLive(actionDiagram('conditional', { condition: 'C2' }), { C2: 0 }, 2);
    expect(off.trace[0].live).toEqual({ C2: 0 });
    expect(off.trace[1].live).toEqual({ C2: 0 });

    const on = runLive(actionDiagram('conditional', { condition: 'C2' }), { C2: 1 }, 2);
    expect(on.trace[0].live).toEqual({ C2: 1, PP1: 1 });
    expect(on.trace[1].live).toEqual({ C2: 1, PP1: 1 });
  });

  it('set action writes its value on activation, keeps it, and stops being active', () => {
    const { trace, state } = runLive(actionDiagram('set'), { B1: 1 }, 3);
    expect(trace[0].live).toEqual({ B1: 1, PP1: 1 }); // activation writes PP1=1
    expect(trace[0].on).toBe(true);
    expect(trace[1].live).toEqual({ B1: 1, PP1: 1 }); // step ends: value persists
    expect(trace[1].on).toBe(false); // action no longer assigns
    expect(trace[2].live).toEqual({ B1: 1, PP1: 1 });
    expect([...state.activeSteps]).toEqual(['s2']);
  });

  it('reset action writes its value on deactivation, keeps it, and stops being active', () => {
    const file = actionDiagram('reset', {}, { symbol: 'PP1', state: '0' });
    const base = { B1: 1, PP1: 1 };
    const { trace, state } = runLive(file, base, 3);
    expect(trace[0].live).toEqual(base); // step 10 still active: reset not fired yet
    expect([...state.activeSteps]).toEqual(['s2']);
    expect(trace[1].live).toEqual({ B1: 1, PP1: 0 }); // deactivation writes PP1=0
    expect(trace[1].outputs).toEqual({ PP1: 0 });
    expect(trace[1].on).toBe(true);
    expect(trace[2].live).toEqual({ B1: 1, PP1: 0 }); // persists: does NOT revert to base PP1=1
    expect(trace[2].on).toBe(false);
  });

  it('a later stored write overwrites an earlier one on the same symbol', () => {
    const { trace, state } = runLive(storedPair(), {}, 4);
    expect(trace[0].live).toEqual({ PP1: 1 }); // step 10 active: set stores PP1=1
    expect(trace[1].live).toEqual({ PP1: 1 }); // step 20 active: stored PP1=1 persists
    expect(trace[2].live).toEqual({ PP1: 0 }); // leaving step 20: reset stores PP1=0
    expect(trace[3].live).toEqual({ PP1: 0 }); // stored PP1=0 persists
    expect([...state.activeSteps]).toEqual(['s3']);
  });

  it('an active action output overrides a stored value on the same symbol', () => {
    const file = {
      version: '1.0',
      meta: { title: 'STORED VS ACTIVE', tags: [] },
      nodes: [
        step('s0', '0', 100, 'initialStep'),
        transition('t0', 180),
        step('s1', '10', 280),
        transition('t1', 380),
        step('s2', '20', 480),
        {
          id: 'aSet',
          type: 'action',
          position: { x: 620, y: 280 },
          data: { label: 'SET PP1', actionType: 'set', actions: [{ symbol: 'PP1', state: '1' }] },
          width: 220,
          height: 92,
        },
        {
          id: 'aCont',
          type: 'action',
          position: { x: 620, y: 480 },
          data: { label: 'DRIVE PP1', actionType: 'continuous', actions: [{ symbol: 'PP1', state: '0' }] },
          width: 220,
          height: 92,
        },
      ],
      edges: [
        edge('e0', 's0', 't0'),
        edge('e1', 't0', 's1'),
        edge('e2', 's1', 't1'),
        edge('e3', 't1', 's2'),
        actionEdge('e4', 's1', 'aSet'),
        actionEdge('e5', 's2', 'aCont'),
      ],
    };
    const { trace } = runLive(file as any, {}, 2);
    expect(trace[0].live).toEqual({ PP1: 1 }); // set stored PP1=1
    expect(trace[1].live).toEqual({ PP1: 0 }); // continuous action overrides with PP1=0
  });

  it('2 second limited/delayed timers hold their configured duration', () => {
    const limited = runLive(actionDiagram('limited', { time: '2' }), {}, 23);
    expect(limited.trace[0].live).toEqual({ PP1: 1 });
    expect(limited.trace[19].live).toEqual({ PP1: 1 }); // 1.9 s
    expect(limited.trace[20].live).toEqual({}); // 2.0 s restored
    expect(limited.trace[22].live).toEqual({});

    const delayed = runLive(actionDiagram('delayed', { time: '2s' }), {}, 23);
    expect(delayed.trace[0].live).toEqual({});
    expect(delayed.trace[19].live).toEqual({}); // 1.9 s
    expect(delayed.trace[20].live).toEqual({ PP1: 1 }); // 2.0 s applied
    expect(delayed.trace[22].live).toEqual({ PP1: 1 });
  });

  it('chained actions resolve their owner step through the action chain', () => {
    const file = {
      version: '1.0',
      meta: { title: 'CHAINED ACTION', tags: [] },
      nodes: [
        step('s0', '0', 100, 'initialStep'),
        transition('t0', 180),
        step('s1', '10', 280),
        transition('t1', 380, 'B1'),
        step('s2', '20', 480),
        {
          id: 'a1',
          type: 'action',
          position: { x: 620, y: 280 },
          data: {
            label: 'WAIT PP1',
            actionType: 'continuous',
            actions: [{ symbol: 'PP1', state: '1' }],
          },
          width: 220,
          height: 92,
        },
        {
          id: 'a2',
          type: 'action',
          position: { x: 860, y: 280 },
          data: {
            label: 'SET Q1',
            actionType: 'pulse',
            actions: [{ symbol: 'Q1', state: '1' }],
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
        actionEdge('e4', 's1', 'a1'),
        actionEdge('e5', 'a1', 'a2'),
      ],
    };
    const compiled = compileDiagram(file as any);
    expect(compiled.actions.find((a) => a.id === 'a2')?.owner).toBe('s1');
    let state = createInitialState(compiled);
    state = tick(state, compiled, {}, TICK_SECONDS); // enters step 10
    expect([...state.activeSteps]).toEqual(['s1']);
    expect(activeActionOutputs(compiled.actions, state)).toEqual({ PP1: 1, Q1: 1 });
    state = tick(state, compiled, {}, TICK_SECONDS);
    expect(activeActionOutputs(compiled.actions, state)).toEqual({ PP1: 1 });
  });
});
