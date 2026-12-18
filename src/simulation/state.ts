// Simulation state — the mutable snapshot the engine advances tick by tick.
// Pure data: no React, no DOM, no app types beyond what the engine compiles.

/** Runtime state of one action node. */
export interface ActionState {
  kind: string; // actionType: continuous | pulse | set | reset | delayed | limited | conditional
  on: boolean; // current output value (0/1)
  elapsed: number; // seconds since the owning step became active
}

export interface SimState {
  /** Active step node ids (the "situation" of the GRAFCET). */
  activeSteps: Set<string>;
  /** Per-action runtime state, keyed by action node id. */
  actions: Map<string, ActionState>;
  /** Join arrival bookkeeping: join node id → set of transition ids that fired into it. */
  joinArrivals: Map<string, Set<string>>;
  /** Simulation time in seconds since start. */
  clock: number;
  /** Action node ids driving conflicting outputs (same output, different owners). */
  conflicts: string[];
  /** Values written by stored (set/reset) actions; they persist across ticks. */
  stored: Record<string, number>;
}

/** A live simulation input (variable) that a user can drive. */
export interface SimInputMeta {
  /** Input name, e.g. PP1 / C1 / X1 (uppercase). */
  name: string;
  /** Numeric (VARIABLE) vs boolean (Pulsador/Interruptor). */
  numeric: boolean;
}

/** Engine input values: Pulsador/Interruptor flags (0/1) and VARIABLE numerics. */
export type SimInputs = Record<string, number>;

export const emptyInputs = (): SimInputs => ({});

/** Seconds advanced per tick at 1× speed (PLC-like scan granularity). */
export const TICK_SECONDS = 0.1;

/** Real-time milliseconds between simulation ticks at a speed multiplier.
 *  Each tick advances TICK_SECONDS, so 1× advances simulated time in real time. */
export function simTickIntervalMs(speed: number): number {
  const s = Number.isFinite(speed) && speed > 0 ? speed : 1;
  return Math.max(16, (TICK_SECONDS * 1000) / s);
}

export function makeActionState(kind: string): ActionState {
  return { kind, on: false, elapsed: 0 };
}

export function cloneState(s: SimState): SimState {
  return {
    activeSteps: new Set(s.activeSteps),
    actions: new Map([...s.actions].map(([k, v]) => [k, { ...v }])),
    joinArrivals: new Map([...s.joinArrivals].map(([k, v]) => [k, new Set(v)])),
    clock: s.clock,
    conflicts: [...s.conflicts],
    stored: { ...s.stored },
  };
}