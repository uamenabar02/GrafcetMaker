// GRAFCET simulation engine (WS2.1 + WS2.3).
//
// Pure functions over the diagram model — no React, no DOM. The UI layer
// (transport controls, input panel, canvas highlighting) will call these.
//
// Evolution follows the textbook IEC 60848 rules, with the editor's actual
// topology in mind:
//   step → transition → step          normal sequence
//   step → transition → andSplit → …  fan-out: every branch head activates
//   step → transition → orSplit  → …  choice: the first branch whose head is
//                                     receptive (cond true / no transition) wins
//   … → transition → join → step      join gating: AND waits for every feeding
//                                     transition, OR passes on the first
//   … → transition → loop marker → …  feedback: markers are pass-through
//
// Unknown/natural-language conditions evaluate to false and never fire —
// safe behaviour for the mixed formal/natural receptivities of real files.

import {
  GrafcetFile,
  GNode,
  divergenceKind,
  isActionType,
  isDivergenceType,
  isStepType,
  isTransitionType,
} from '../domain/model';
import { evalCond, parseCondition, type Cond } from './conditions';
import { conditionsToText } from '../domain/structured';
import { evaluateActions, parseActionTime, type CompiledAction } from './actions';
import { makeActionState, TICK_SECONDS, type SimInputs, type SimState } from './state';

export interface CompiledTargetStep {
  kind: 'step';
  step: string;
}
export interface CompiledTargetAndSplit {
  kind: 'andSplit';
  heads: string[];
}
export interface CompiledTargetOrSplit {
  kind: 'orSplit';
  /** Head steps in deterministic (left→right) position order. */
  branches: Array<{ head: string; cond: Cond | null }>;
}
export interface CompiledTargetJoin {
  kind: 'join';
  join: string;
}
export type CompiledTarget = CompiledTargetStep | CompiledTargetAndSplit | CompiledTargetOrSplit | CompiledTargetJoin;

export interface CompiledTransition {
  id: string;
  node: GNode;
  /** Upstream step ids (resolved through pass-through nodes). */
  inputs: string[];
  cond: Cond | null;
  targets: CompiledTarget[];
  order: number; // deterministic sort key (y, then x, then id)
}

export interface CompiledJoin {
  id: string;
  and: boolean;
  /** Transition ids that fire into this join. */
  feeders: string[];
  /** Step ids downstream of the join. */
  outs: string[];
}

export interface CompiledDiagram {
  steps: string[];
  transitions: CompiledTransition[];
  joins: Map<string, CompiledJoin>;
  actions: CompiledAction[];
  initialSteps: string[];
}

const LOOP_MARKERS = new Set(['loopNode', 'startLoop', 'endLoop']);
const isPassThrough = (t: string) => isDivergenceType(t) || LOOP_MARKERS.has(t);

// Real receptivity text lives in `comment`; `label` holds the transition
// number ("20", "30"). Structured `conditions` rows take precedence when
// present and keep Comment independent; comment/label fallbacks serve legacy
// files and grafcet.io imports.
function condOf(t: { data?: Record<string, any> } | undefined): Cond | null {
  const rows = Array.isArray(t?.data?.conditions) ? t!.data!.conditions : [];
  const structured = conditionsToText(rows).trim();
  const comment = String(t?.data?.comment ?? '').trim();
  return parseCondition(structured || comment || String(t?.data?.label ?? ''));
}

export function compileDiagram(file: GrafcetFile): CompiledDiagram {
  const nodes = file.nodes || [];
  const edges = file.edges || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const outEdges = new Map<string, GrafcetFile['edges']>();
  const inEdges = new Map<string, GrafcetFile['edges']>();
  for (const e of edges) {
    outEdges.set(e.source, [...(outEdges.get(e.source) || []), e]);
    inEdges.set(e.target, [...(inEdges.get(e.target) || []), e]);
  }
  const seenGuard = (id: string, seen: Set<string>) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };

  // Resolve upstream steps of a node (through pass-through nodes).
  const inputsOf = (id: string, seen = new Set<string>()): string[] => {
    if (!seenGuard(id, seen)) return [];
    const res: string[] = [];
    for (const e of inEdges.get(id) || []) {
      const s = byId.get(e.source);
      if (!s) continue;
      if (isStepType(s.type)) res.push(s.id);
      else if (isPassThrough(s.type)) res.push(...inputsOf(s.id, seen));
      // transitions / actions upstream are not valid sequence inputs
    }
    return res;
  };

  // Resolve downstream steps of a node (through pass-through nodes).
  const forwardSteps = (id: string, seen = new Set<string>()): string[] => {
    if (!seenGuard(id, seen)) return [];
    const res: string[] = [];
    for (const e of outEdges.get(id) || []) {
      const t = byId.get(e.target);
      if (!t) continue;
      if (isStepType(t.type)) res.push(t.id);
      else if (isPassThrough(t.type)) res.push(...forwardSteps(t.id, seen));
    }
    return res;
  };

  const steps = nodes.filter((n) => isStepType(n.type)).map((n) => n.id);

  // The first step reachable from one edge's target (through pass-through nodes).
  const headOfEdge = (e: GrafcetFile['edges'][number]): string | null => {
    const t = byId.get(e.target);
    if (!t) return null;
    if (isStepType(t.type)) return t.id;
    if (isPassThrough(t.type)) {
      const all = forwardSteps(t.id, new Set());
      return all[0] ?? null;
    }
    return null;
  };

  // Joins: feeders are transitions behind every incoming path; outs the downstream steps.
  const joins = new Map<string, CompiledJoin>();
  for (const n of nodes) {
    if (!isDivergenceType(n.type)) continue;
    const { join } = divergenceKind(n.type);
    if (!join) continue;
    const feeders: string[] = [];
    const collectFeeders = (id: string, seen = new Set<string>()) => {
      if (!seenGuard(id, seen)) return;
      for (const e of inEdges.get(id) || []) {
        const s = byId.get(e.source);
        if (!s) continue;
        if (isTransitionType(s.type)) feeders.push(s.id);
        else if (isPassThrough(s.type)) collectFeeders(s.id, seen);
      }
    };
    collectFeeders(n.id);
    joins.set(n.id, { id: n.id, and: divergenceKind(n.type).and, feeders, outs: forwardSteps(n.id) });
  }

  // Transitions.
  const transitions: CompiledTransition[] = [];
  for (const n of nodes) {
    if (!isTransitionType(n.type)) continue;
    const inputs = inputsOf(n.id);
    const cond = condOf(n);
    const targets: CompiledTarget[] = [];
    for (const e of outEdges.get(n.id) || []) {
      const t = byId.get(e.target);
      if (!t) continue;
      if (isStepType(t.type)) {
        targets.push({ kind: 'step', step: t.id });
      } else if (isTransitionType(t.type)) {
        continue; // transition→transition is invalid topology; ignore
      } else if (isDivergenceType(t.type)) {
        const { and, join } = divergenceKind(t.type);
        if (join) {
          targets.push({ kind: 'join', join: t.id });
          continue;
        }
        if (and) {
          const heads = forwardSteps(t.id);
          targets.push({ kind: 'andSplit', heads });
        } else {
          // OR split: branch = each outgoing edge's head step, plus that
          // head's first outgoing transition's condition (if any).
          const branches = (outEdges.get(t.id) || [])
            .map((be) => {
              const head = headOfEdge(be);
              if (!head) return null;
              const headNode = byId.get(head)!;
              const headT = (outEdges.get(headNode.id) || [])
                .map((he) => byId.get(he.target))
                .find((tn) => tn && isTransitionType(tn.type));
              return { head, cond: headT ? condOf(headT) : null };
            })
            .filter((b): b is { head: string; cond: Cond | null } => b !== null)
            .sort((a, b) => {
              const pa = byId.get(a.head)!.position;
              const pb = byId.get(b.head)!.position;
              return pa.x - pb.x || pa.y - pb.y;
            });
          targets.push({ kind: 'orSplit', branches });
        }
      } else if (LOOP_MARKERS.has(t.type)) {
        // pass-through: append the resolved downstream targets of the marker
        const thru = (outEdges.get(t.id) || []).map((te) => byId.get(te.target)).filter(Boolean) as GNode[];
        for (const tt of thru) {
          if (isStepType(tt.type)) targets.push({ kind: 'step', step: tt.id });
          else if (isTransitionType(tt.type)) continue;
        }
      }
    }
    transitions.push({
      id: n.id,
      node: n,
      inputs,
      cond,
      targets,
      order: n.position.y * 100000 + n.position.x,
    });
  }

  // Actions: owner = the step feeding them. A direct step edge wins; otherwise
  // an action-source chain resolves through to the upstream owning step.
  const actionOwner = (id: string, seen = new Set<string>()): string | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    const incoming = inEdges.get(id) || [];
    for (const e of incoming) {
      const s = byId.get(e.source);
      if (s && isStepType(s.type)) return s.id;
    }
    for (const e of incoming) {
      const s = byId.get(e.source);
      if (!s || !isActionType(s.type)) continue;
      const owner = actionOwner(s.id, seen);
      if (owner) return owner;
    }
    return null;
  };
  const actions: CompiledAction[] = [];
  for (const n of nodes) {
    if (!isActionType(n.type)) continue;
    actions.push({
      id: n.id,
      node: n,
      kind: String(n.data?.actionType || 'continuous'),
      owner: actionOwner(n.id),
      timeS: parseActionTime(String(n.data?.time ?? '')),
      cond: parseCondition(String(n.data?.condition ?? '')),
    });
  }

  const initialSteps = nodes.filter((n) => n.type === 'initialStep').map((n) => n.id);

  return { steps, transitions, joins, actions, initialSteps };
}

export function createInitialState(compiled: CompiledDiagram): SimState {
  const actions = new Map<string, ReturnType<typeof makeActionState>>();
  for (const a of compiled.actions) actions.set(a.id, makeActionState(a.kind));
  return {
    activeSteps: new Set(compiled.initialSteps),
    actions,
    joinArrivals: new Map(),
    clock: 0,
    conflicts: [],
    stored: {},
  };
}

/** Advance one tick. Pure: returns a new state, never mutates `state`. */
export function tick(
  state: SimState,
  compiled: CompiledDiagram,
  inputs: SimInputs,
  dt: number,
): SimState {
  // 1. Fire receptive transitions in a deterministic order (position y → x → id).
  //    A step with SEVERAL outgoing transitions is an implicit OR divergence:
  //    only ONE of them may fire per activation (IEC 60848). Once a step's
  //    transition fires, that step is "consumed" and its other transitions are
  //    skipped this tick, so the cycle continues on a single branch.
  const sorted = [...compiled.transitions].sort(
    (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1),
  );
  const firing: CompiledTransition[] = [];
  const consumed = new Set<string>();
  for (const t of sorted) {
    if (!t.inputs.every((s) => state.activeSteps.has(s))) continue;
    if (!evalCond(t.cond, inputs)) continue;
    if (t.inputs.some((s) => consumed.has(s))) continue; // OR: branch already taken
    firing.push(t);
    for (const s of t.inputs) consumed.add(s);
  }

  const next = new Set(state.activeSteps);

  // 2. Deactivate the inputs of all firing transitions first, then apply
  //    their outputs (activation wins over deactivation on self-loops).
  for (const t of firing) for (const s of t.inputs) next.delete(s);

  const arrivals = new Map(state.joinArrivals);
  const join = (id: string) => compiled.joins.get(id);

  for (const t of firing) {
    for (const target of t.targets) {
      switch (target.kind) {
        case 'step':
          next.add(target.step);
          break;
        case 'andSplit':
          for (const h of target.heads) next.add(h);
          break;
        case 'orSplit': {
          // First receptive branch (head without transition = unconditional).
          const chosen =
            target.branches.find((b) => b.cond === null || evalCond(b.cond, inputs)) || null;
          if (chosen) next.add(chosen.head);
          break;
        }
        case 'join': {
          const j = join(target.join);
          if (!j) break;
          const a = new Set(arrivals.get(j.id) || []);
          a.add(t.id);
          if (!j.and || a.size >= j.feeders.length) {
            for (const s of j.outs) next.add(s);
            arrivals.set(j.id, new Set()); // fired — reset arrivals
          } else {
            arrivals.set(j.id, a); // one branch arrived; keep waiting
          }
          break;
        }
      }
    }
  }

  // 3. Actions. On the very first tick the initial steps count as freshly
  //    activated (rising edge), so pulse/set actions on them fire at start.
  const prevForActions = state.clock === 0 ? new Set<string>() : state.activeSteps;
  const ae = evaluateActions(
    compiled.actions,
    prevForActions,
    next,
    new Map([...state.actions].map(([k, v]) => [k, { on: v.on, elapsed: v.elapsed }])),
    inputs,
    dt,
  );
  const nextActions = new Map(
    compiled.actions.map((a) => [
      a.id,
      makeActionState(a.kind),
    ]),
  );
  for (const [id, v] of ae.next) {
    const base = nextActions.get(id)!;
    base.on = v.on;
    base.elapsed = v.elapsed;
  }
  // Stored (set/reset) writes persist; a later write overwrites the same symbol.
  const stored = { ...state.stored, ...ae.storedWrites };

  return {
    activeSteps: next,
    actions: nextActions,
    joinArrivals: arrivals,
    clock: state.clock + dt,
    conflicts: ae.conflicts,
    stored,
  };
}

/** Convenience: run N ticks from an initial state. */
export function runTicks(
  compiled: CompiledDiagram,
  inputs: SimInputs,
  n: number,
  dt: number = TICK_SECONDS,
): SimState {
  let s = createInitialState(compiled);
  for (let i = 0; i < n; i++) s = tick(s, compiled, inputs, dt);
  return s;
}