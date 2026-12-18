import { describe, it, expect } from 'vitest';
import { compileDiagram, createInitialState, runTicks, tick } from '../src/simulation/engine';
import { collectInputs, evalCond, parseCondition } from '../src/simulation/conditions';
import { TICK_SECONDS, simTickIntervalMs, type SimInputs } from '../src/simulation/state';
import {
  andJoin,
  andSplit,
  comparison,
  commentCondition,
  conditional,
  conflict,
  continuousAction,
  delayedAction,
  implicitOr,
  limitedAction,
  linear,
  loop,
  negation,
  orBothUnconditional,
  orJoin,
  orSplit,
  orSplitPlain,
  pulseAction,
} from '../src/simulation/fixtures';

const IN = (inputs: SimInputs) => inputs;
const run = (file: any, inputs: SimInputs, n: number) => {
  const c = compileDiagram(file);
  return runTicks(c, inputs, n, TICK_SECONDS);
};
const activeOf = (s: { activeSteps: Set<string> }) => [...s.activeSteps].sort();

describe('condition parser', () => {
  it('empty text means unconditional', () => {
    expect(parseCondition('')).toBeNull();
    expect(parseCondition('   ')).toBeNull();
    expect(evalCond(null, {})).toBe(true);
  });
  it('bare identifiers are truthy when their input != 0', () => {
    expect(evalCond(parseCondition('I1'), { I1: 1 })).toBe(true);
    expect(evalCond(parseCondition('I1'), {})).toBe(false);
    expect(evalCond(parseCondition('i1'), { I1: 1 })).toBe(true); // case-insensitive
  });
  it('NO/NOT negate', () => {
    expect(evalCond(parseCondition('NO PP1'), { PP1: 0 })).toBe(true);
    expect(evalCond(parseCondition('NO PP1'), { PP1: 1 })).toBe(false);
    expect(evalCond(parseCondition('NOT PP1'), { PP1: 1 })).toBe(false);
    expect(evalCond(parseCondition('NOT PP1'), { PP1: 0 })).toBe(true);
  });
  it('AND / OR / XOR combine', () => {
    expect(evalCond(parseCondition('I1 AND I2'), { I1: 1, I2: 1 })).toBe(true);
    expect(evalCond(parseCondition('I1 AND I2'), { I1: 1, I2: 0 })).toBe(false);
    expect(evalCond(parseCondition('I1 OR I2'), { I1: 0, I2: 1 })).toBe(true);
    expect(evalCond(parseCondition('I1 XOR I2'), { I1: 1, I2: 1 })).toBe(false);
    expect(evalCond(parseCondition('I1 XOR I2'), { I1: 1, I2: 0 })).toBe(true);
  });
  it('parentheses group', () => {
    expect(evalCond(parseCondition('(NOT PP1) AND PP2'), { PP1: 0, PP2: 1 })).toBe(true);
    expect(evalCond(parseCondition('(NOT PP1) AND PP2'), { PP1: 0, PP2: 0 })).toBe(false);
  });
  it('numeric comparisons', () => {
    expect(evalCond(parseCondition('X1 > 50'), { X1: 100 })).toBe(true);
    expect(evalCond(parseCondition('X1 > 50'), { X1: 10 })).toBe(false);
    expect(evalCond(parseCondition('X2 == 10'), { X2: 10 })).toBe(true);
    expect(evalCond(parseCondition('X2 = 10'), { X2: 10 })).toBe(true);
    expect(evalCond(parseCondition('X1 >= 50'), { X1: 50 })).toBe(true);
    expect(evalCond(parseCondition('X1 <> 3'), { X1: 5 })).toBe(true);
  });
  it('literal keywords and numbers', () => {
    expect(evalCond(parseCondition('YES'), {})).toBe(true);
    expect(evalCond(parseCondition('1'), {})).toBe(true); // transition numbers scan as true
    expect(evalCond(parseCondition('0'), {})).toBe(false);
  });
  it('natural-language receptivity evaluates false, never throws', () => {
    expect(() => evalCond(parseCondition('C2 - VERTICAL IS UP AND C3 IS AT WORK'), {})).not.toThrow();
    expect(evalCond(parseCondition('C2 - VERTICAL IS UP AND C3 IS AT WORK'), {})).toBe(false);
  });
  it('malformed text never fires, never throws', () => {
    expect(() => evalCond(parseCondition('(NOT PP1'), { PP1: 0 })).not.toThrow();
    expect(evalCond(parseCondition('(NOT PP1'), { PP1: 0 })).toBe(false);
  });
});

describe('natural-language receptivities (comment-first, descriptive words neutral)', () => {
  it('reads the receptivity from comment, label number as fallback', () => {
    const c = compileDiagram(commentCondition);
    const t = c.transitions.find((t) => t.id === 't1')!;
    expect(evalCond(t.cond, { PD1: 0 })).toBe(true); // "NO PD1" with PD1 absent
    expect(evalCond(t.cond, { PD1: 1 })).toBe(false);
  });
  it('"C1 AND C3 AT HOME" evaluates as C1 AND C3', () => {
    expect(evalCond(parseCondition('C1 AND C3 AT HOME'), { C1: 1, C3: 1 })).toBe(true);
    expect(evalCond(parseCondition('C1 AND C3 AT HOME'), { C1: 1 })).toBe(false); // C3 = 0
  });
  it('full grafcet.io-style receptivity reduces to its tag identifiers', () => {
    const cond = '(C2 - VERTICAL IS UP) AND (C3 - GIRATORIO IS AT WORK) AND (C1 - HORIZONTAL IS AT PLACE)';
    expect(evalCond(parseCondition(cond), { C1: 1, C2: 1, C3: 1 })).toBe(true);
    expect(evalCond(parseCondition(cond), { C1: 1, C2: 1 })).toBe(false); // C3 missing = 0
  });
  it('a purely descriptive receptivity is neutral (never blocks)', () => {
    expect(evalCond(parseCondition('AT HOME'), {})).toBe(true);
  });
  it('comparisons on unknown tags stay false (numeric gates need the input)', () => {
    expect(evalCond(parseCondition('X9 > 50'), {})).toBe(false);
  });
  it('collectInputs lists only tag-like identifiers', () => {
    const acc = collectInputs(parseCondition('C1 AND C3 AT HOME'));
    expect([...acc.keys()].sort()).toEqual(['C1', 'C3']);
  });
  it('the comment-condition diagram evolves on PD1', () => {
    expect(activeOf(run(commentCondition, IN({ PD1: 0 }), 1))).toEqual(['s1']);
    expect(activeOf(run(commentCondition, IN({ PD1: 1 }), 1))).toEqual(['s0']);
  });
});

describe('collectInputs (input panel auto-generation)', () => {
  it('lists boolean inputs', () => {
    const acc = collectInputs(parseCondition('I1 OR NO PP2'));
    expect(acc.get('I1')).toBe(false);
    expect(acc.get('PP2')).toBe(false);
  });
  it('marks inputs used in numeric comparisons', () => {
    const acc = collectInputs(parseCondition('X1 > 50 AND PP3'));
    expect(acc.get('X1')).toBe(true);
    expect(acc.get('PP3')).toBe(false);
  });
  it('empty conditions contribute nothing', () => {
    expect(collectInputs(null).size).toBe(0);
  });
});

describe('simulation run clock', () => {
  it('ticks every TICK_SECONDS of real time at 1× and scales with speed', () => {
    expect(simTickIntervalMs(1)).toBe(TICK_SECONDS * 1000); // 0.1 s sim per 100 ms real
    expect(simTickIntervalMs(2)).toBe(50);
    expect(simTickIntervalMs(0.5)).toBe(200);
    expect(simTickIntervalMs(5)).toBe(20);
  });

  it('a 2 s timer takes 20 ticks at 1×', () => {
    const ticksFor2s = Math.round(2 / TICK_SECONDS);
    expect(ticksFor2s).toBe(20);
    expect((ticksFor2s * simTickIntervalMs(1)) / 1000).toBeCloseTo(2, 6);
  });
});

describe('compilation', () => {
  it('resolves transition inputs through the spine', () => {
    const c = compileDiagram(linear);
    const t1 = c.transitions.find((t) => t.id === 't1')!;
    expect(t1.inputs).toEqual(['s0']);
    expect(t1.cond).toBeNull(); // empty condition = unconditional
  });
  it('parses the transition condition', () => {
    const c = compileDiagram(conditional);
    const t1 = c.transitions.find((t) => t.id === 't1')!;
    expect(evalCond(t1.cond, { I1: 1 })).toBe(true);
  });
  it('marks the initial step', () => {
    const c = compileDiagram(linear);
    expect(c.initialSteps).toEqual(['s0']);
    expect(activeOf(createInitialState(c))).toEqual(['s0']);
  });
});

describe('evolution — linear sequence', () => {
  it('advances one transition per tick', () => {
    expect(activeOf(run(linear, IN({}), 1))).toEqual(['s1']);
    expect(activeOf(run(linear, IN({}), 2))).toEqual(['s2']);
  });
  it('no transition fires while its condition is false', () => {
    const c = compileDiagram(conditional);
    const s = runTicks(c, IN({}), 3);
    expect(activeOf(s)).toEqual(['s0']);
  });
  it('condition true releases the step', () => {
    const c = compileDiagram(conditional);
    const s = runTicks(c, IN({ I1: 1 }), 1);
    expect(activeOf(s)).toEqual(['s1']);
  });
});

describe('evolution — conditions', () => {
  it('NO <input> fires when the input is absent', () => {
    expect(activeOf(run(negation, IN({ PP1: 0 }), 1))).toEqual(['s1']);
    expect(activeOf(run(negation, IN({ PP1: 1 }), 1))).toEqual(['s0']);
  });
  it('numeric comparison gates the transition', () => {
    expect(activeOf(run(comparison, IN({ X1: 100 }), 1))).toEqual(['s1']);
    expect(activeOf(run(comparison, IN({ X1: 10 }), 1))).toEqual(['s0']);
  });
});

describe('evolution — divergences', () => {
  it('AND split activates every branch head', () => {
    expect(activeOf(run(andSplit, IN({}), 1))).toEqual(['sa', 'sb']);
  });
  it('OR split picks the receptive branch', () => {
    expect(activeOf(run(orSplit, IN({ I1: 1, I2: 0 }), 1))).toEqual(['sa']);
    expect(activeOf(run(orSplit, IN({ I1: 0, I2: 1 }), 1))).toEqual(['sb']);
  });
  it('OR split waits when no branch is receptive', () => {
    expect(activeOf(run(orSplit, IN({ I1: 0, I2: 0 }), 1))).toEqual([]);
  });
  it('OR split without branch transitions takes the first (leftmost) branch', () => {
    expect(activeOf(run(orSplitPlain, IN({}), 1))).toEqual(['sa']);
  });
});

describe('evolution — OR by multiple outgoing transitions (implicit OR divergence)', () => {
  it('complementary conditions pick exactly one branch', () => {
    // PD1 absent -> "NO PD1" true -> main branch 30
    expect(activeOf(run(implicitOr, IN({ PD1: 0 }), 1))).toEqual(['s30']);
    // PD1 present -> branch 31
    expect(activeOf(run(implicitOr, IN({ PD1: 1 }), 1))).toEqual(['s31']);
  });
  it('when both transitions are receptive, only ONE branch continues', () => {
    // Both unconditional: the engine must NOT run both branches (IEC 60848 OR).
    const s = run(orBothUnconditional, IN({}), 1);
    expect(s.activeSteps.size).toBe(1);
    expect(activeOf(s)).toEqual(['s30']); // leftmost / deterministic first
  });
});

describe('evolution — joins', () => {
  it('OR join releases on the first arriving branch', () => {
    const c = compileDiagram(orJoin);
    const s1 = runTicks(c, IN({ I1: 1, I2: 0 }), 1); // split opens
    expect(activeOf(s1)).toEqual(['sa', 'sb']);
    const s2 = tick(s1, c, IN({ I1: 1, I2: 0 }), TICK_SECONDS);
    expect(activeOf(s2)).toContain('s2');
  });
  it('AND join waits for every branch', () => {
    const c = compileDiagram(andJoin);
    let s = runTicks(c, IN({ I1: 1, I2: 0 }), 1); // split opens
    expect(activeOf(s)).toEqual(['sa', 'sb']);
    s = tick(s, c, IN({ I1: 1, I2: 0 }), TICK_SECONDS); // branch A arrives only
    expect(activeOf(s)).toEqual(['sb']);
    expect(activeOf(s)).not.toContain('s2');
    s = tick(s, c, IN({ I1: 1, I2: 1 }), TICK_SECONDS); // branch B arrives
    expect(activeOf(s)).toEqual(['s2']);
  });
});

describe('evolution — feedback loop', () => {
  it('loop marker passes activation back to the earlier step', () => {
    expect(activeOf(run(loop, IN({}), 1))).toEqual(['s1']);
    expect(activeOf(run(loop, IN({}), 2))).toEqual(['s0']);
  });
});

describe('actions', () => {
  it('continuous action is on while the owner step is active', () => {
    const s = run(continuousAction, IN({}), 1);
    expect(s.actions.get('a0')!.on).toBe(true);
  });
  it('delayed action turns on only after its time', () => {
    const c = compileDiagram(delayedAction);
    const early = runTicks(c, IN({}), 5);
    expect(early.actions.get('a0')!.on).toBe(false);
    const late = runTicks(c, IN({}), 12);
    expect(late.actions.get('a0')!.on).toBe(true);
  });
  it('limited action turns off after its time', () => {
    const c = compileDiagram(limitedAction);
    const start = runTicks(c, IN({}), 1);
    expect(start.actions.get('a0')!.on).toBe(true);
    const late = runTicks(c, IN({}), 12);
    expect(late.actions.get('a0')!.on).toBe(false);
  });
  it('pulse fires for exactly one tick on activation', () => {
    const s1 = run(pulseAction, IN({}), 1);
    expect(s1.actions.get('a0')!.on).toBe(true);
    const s2 = run(pulseAction, IN({}), 2);
    expect(s2.actions.get('a0')!.on).toBe(false);
  });
  it('same output driven by two active steps is a conflict', () => {
    const s = run(conflict, IN({}), 1);
    expect(activeOf(s)).toEqual(['sa', 'sb']);
    expect(s.conflicts.length).toBeGreaterThan(0);
  });
});
