// Golden fixtures for the simulator (WS2.8). Each fixture is a small but real
// GRAFCET topology using the editor's actual node ids/types/handles, plus the
// expected evolution. Reused by the test suite and (later) by the demo panel.

import { GrafcetFile, GEdge, GNode } from '../domain/model';

const node = (id: string, type: string, x: number, y: number, data: Record<string, any> = {}): GNode => ({
  id,
  type,
  position: { x, y },
  data,
});
const edge = (id: string, source: string, target: string, sourceHandle?: string, targetHandle?: string): GEdge => ({
  id,
  source,
  target,
  ...(sourceHandle ? { sourceHandle } : {}),
  ...(targetHandle ? { targetHandle } : {}),
});
const file = (nodes: GNode[], edges: GEdge[]): GrafcetFile => ({
  version: '1.0',
  createdWith: 'grafcetmaker-tests',
  createdAt: '2026-12-17T00:00:00.000Z',
  counter: nodes.length,
  nodes,
  edges,
});

/** step ↔ transition on a vertical spine, bottom→top handles. */
const seq = (id: string, from: string, to: string) => edge(id, from, to, 'bottom', 'top');
const act = (id: string, from: string, to: string) => edge(id, from, to, 'right', 'left');

// 1. Linear sequence: S0 →T1→ S1 →T2→ S2.
export const linear = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('s1', 'step', 400, 220, { label: '10' }),
    node('t2', 'transition', 400, 280, { label: '' }),
    node('s2', 'step', 400, 340, { label: '20' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1'), seq('e3', 's1', 't2'), seq('e4', 't2', 's2')],
);

// 2. Condition on the transition: fires only with I1.
export const conditional = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: 'I1' }),
    node('s1', 'step', 400, 220, { label: '10' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1')],
);

// 3. Negation: "NO PP1" fires while PP1 is absent.
export const negation = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: 'NO PP1' }),
    node('s1', 'step', 400, 220, { label: '10' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1')],
);

// 4. Numeric comparison: X1 > 50.
export const comparison = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: 'X1 > 50' }),
    node('s1', 'step', 400, 220, { label: '10' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1')],
);

// 5. AND divergence: every branch head activates together.
export const andSplit = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('d1', 'andSplit', 400, 220, { width: 260 }),
    node('sa', 'step', 350, 280, { label: '10' }),
    node('sb', 'step', 450, 280, { label: '20' }),
  ],
  [
    seq('e1', 's0', 't1'),
    edge('e2', 't1', 'd1', 'bottom', 'handle-13'),
    edge('e3', 'd1', 'sa', 'source-0', 'top'),
    edge('e4', 'd1', 'sb', 'source-25', 'top'),
  ],
);

// 6. OR divergence with conditions on the branch heads' transitions.
export const orSplit = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('d1', 'orSplit', 400, 220, { width: 260 }),
    node('sa', 'step', 350, 280, { label: '10' }),
    node('ta', 'transition', 350, 340, { label: 'I1' }),
    node('sa2', 'step', 350, 400, { label: '11' }),
    node('sb', 'step', 450, 280, { label: '20' }),
    node('tb', 'transition', 450, 340, { label: 'I2' }),
    node('sb2', 'step', 450, 400, { label: '21' }),
  ],
  [
    seq('e1', 's0', 't1'),
    edge('e2', 't1', 'd1', 'bottom', 'handle-13'),
    edge('e3', 'd1', 'sa', 'source-0', 'top'),
    edge('e4', 'd1', 'sb', 'source-25', 'top'),
    seq('e5', 'sa', 'ta'),
    seq('e6', 'ta', 'sa2'),
    seq('e7', 'sb', 'tb'),
    seq('e8', 'tb', 'sb2'),
  ],
);

// 7. OR divergence without branch transitions (editor default): first branch wins.
export const orSplitPlain = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('d1', 'orSplit', 400, 220, { width: 260 }),
    node('sa', 'step', 350, 280, { label: '10' }),
    node('sb', 'step', 450, 280, { label: '20' }),
  ],
  [
    seq('e1', 's0', 't1'),
    edge('e2', 't1', 'd1', 'bottom', 'handle-13'),
    edge('e3', 'd1', 'sa', 'source-0', 'top'),
    edge('e4', 'd1', 'sb', 'source-25', 'top'),
  ],
);

// 8. Feedback loop: S1 loops back to S0 through a loopNode.
export const loop = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t0', 'transition', 400, 160, { label: '' }),
    node('s1', 'step', 300, 220, { label: '10' }),
    node('t1', 'transition', 300, 280, { label: '' }),
    node('lp', 'loopNode', 400, 340, { marker: '*' }),
  ],
  [
    seq('e1', 's0', 't0'),
    seq('e2', 't0', 's1'),
    seq('e3', 's1', 't1'),
    seq('e4', 't1', 'lp'),
    edge('e5', 'lp', 's0', 'top', 'bottom'),
  ],
);

/** Shared parallel branches ending in a join (parameterised join type). */
const joinDiagram = (joinType: 'orJoin' | 'andJoin'): GrafcetFile =>
  file(
    [
      node('s0', 'initialStep', 400, 100, { label: '0' }),
      node('t1', 'transition', 400, 160, { label: '' }),
      node('d1', 'andSplit', 400, 220, { width: 260 }),
      node('sa', 'step', 350, 280, { label: '10' }),
      node('ta', 'transition', 350, 340, { label: 'I1' }),
      node('sb', 'step', 450, 280, { label: '20' }),
      node('tb', 'transition', 450, 340, { label: 'I2' }),
      node('j1', joinType, 400, 400, { width: 260 }),
      node('s2', 'step', 400, 460, { label: '30' }),
    ],
    [
      seq('e1', 's0', 't1'),
      edge('e2', 't1', 'd1', 'bottom', 'handle-13'),
      edge('e3', 'd1', 'sa', 'source-0', 'top'),
      edge('e4', 'd1', 'sb', 'source-25', 'top'),
      seq('e5', 'sa', 'ta'),
      seq('e6', 'sb', 'tb'),
      edge('e7', 'ta', 'j1', 'bottom', 'handle-13'),
      edge('e8', 'tb', 'j1', 'bottom', 'handle-13'),
      edge('e9', 'j1', 's2', 'source-13', 'top'),
    ],
  );

// 9. OR join: the first branch to arrive releases the exit step.
export const orJoin = joinDiagram('orJoin');

// 10. AND join: waits for every branch to arrive.
export const andJoin = joinDiagram('andJoin');

// 11. Continuous action on the initial step.
export const continuousAction = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('a0', 'action', 620, 100, { label: 'OUT1', actionType: 'continuous' }),
  ],
  [act('e1', 's0', 'a0')],
);

// 12. Delayed action (1 s) — on only after 10 ticks of dt=0.1.
export const delayedAction = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('a0', 'action', 620, 100, { label: 'OUT1', actionType: 'delayed', time: '1s' }),
  ],
  [act('e1', 's0', 'a0')],
);

// 13. Limited action (1 s) — on while the step is active, off after 1 s.
export const limitedAction = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('a0', 'action', 620, 100, { label: 'OUT1', actionType: 'limited', time: '1s' }),
  ],
  [act('e1', 's0', 'a0')],
);

// 14. Pulse action on a step that activates mid-simulation.
export const pulseAction = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('s1', 'step', 400, 220, { label: '10' }),
    node('a0', 'action', 620, 220, { label: 'OUT1', actionType: 'pulse' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1'), act('e3', 's1', 'a0')],
);

// 16. Implicit OR divergence: one step feeds TWO outgoing transitions
//     (transition 20 "NO PD1" -> 30, transition 21 "PD1" -> 31), exactly as
//     in AGILE TECH V2. Only one branch may continue (IEC 60848 OR).
export const implicitOr = file(
  [
    node('s20', 'initialStep', 400, 400, { label: '20' }),
    node('t20', 'transition', 300, 460, { label: 'NO PD1', comment: '' }),
    node('s30', 'step', 300, 520, { label: '30' }),
    node('t21', 'transition', 700, 460, { label: 'PD1', comment: '' }),
    node('s31', 'step', 700, 520, { label: '31' }),
  ],
  [
    seq('e1', 's20', 't20'),
    seq('e2', 't20', 's30'),
    seq('e3', 's20', 't21'),
    seq('e4', 't21', 's31'),
  ],
);

// 17. Same shape but BOTH transitions unconditional: exposes the
//     "fires every receptive transition" bug (both branches would run).
export const orBothUnconditional = file(
  [
    node('s20', 'initialStep', 400, 400, { label: '20' }),
    node('t20', 'transition', 300, 460, { label: '' }),
    node('s30', 'step', 300, 520, { label: '30' }),
    node('t21', 'transition', 700, 460, { label: '' }),
    node('s31', 'step', 700, 520, { label: '31' }),
  ],
  [
    seq('e1', 's20', 't20'),
    seq('e2', 't20', 's30'),
    seq('e3', 's20', 't21'),
    seq('e4', 't21', 's31'),
  ],
);
// 18. Real-file shape (AGILE TECH V2): receptivity lives in `comment`, the
//     transition number in `label`.
export const commentCondition = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '20', comment: 'NO PD1' }),
    node('s1', 'step', 400, 220, { label: '30' }),
  ],
  [seq('e1', 's0', 't1'), seq('e2', 't1', 's1')],
);

// 15. Conflict: two active steps drive the same output through different actions.
export const conflict = file(
  [
    node('s0', 'initialStep', 400, 100, { label: '0' }),
    node('t1', 'transition', 400, 160, { label: '' }),
    node('d1', 'andSplit', 400, 220, { width: 260 }),
    node('sa', 'step', 350, 280, { label: '10' }),
    node('aa', 'action', 350, 340, { label: 'OUT1', actionType: 'continuous' }),
    node('sb', 'step', 450, 280, { label: '20' }),
    node('ab', 'action', 450, 340, { label: 'OUT1', actionType: 'continuous' }),
  ],
  [
    seq('e1', 's0', 't1'),
    edge('e2', 't1', 'd1', 'bottom', 'handle-13'),
    edge('e3', 'd1', 'sa', 'source-0', 'top'),
    edge('e4', 'd1', 'sb', 'source-25', 'top'),
    act('e5', 'sa', 'aa'),
    act('e6', 'sb', 'ab'),
  ],
);