// Action execution (WS2.4): given the active-step situation before and after a
// tick, evaluate each action's output. IEC 60848 semantics, simplified:
//   continuous  — on while the owning step is active
//   pulse       — on for exactly one tick, on the step's rising edge
//   set         — latches when the step activates; stays until a reset clears it
//   reset       — latches when the step deactivates; clears an older set on the
//                 same symbol
//   delayed     — on N seconds after the step becomes active; ends with the step
//   limited     — on while the step is active, but off again after N seconds
//   conditional — on while the step is active AND the extra condition holds
//
// Stored assignments (set/reset) are resolution-ordered: the latest trigger
// clears an older stored assignment on the same symbol.
//
// Conflicts are not resolved: any output label driven by active actions with
// different owning steps is reported (the UI paints it red).

import { evalCond, parseCondition } from './conditions';
import type { SimInputs, SimState } from './state';

export interface CompiledAction {
  id: string;
  node: any;
  kind: string;
  owner: string | null; // owning step id
  timeS: number; // delayed/limited seconds
  cond: ReturnType<typeof parseCondition>;
}

export interface ActionEvalResult {
  /** next per-action state keyed by action id */
  next: Map<string, { on: boolean; elapsed: number; latched: boolean }>;
  conflicts: string[];
}

/** "5s", "T#5s", "500ms", "5min", "2 MIN" → seconds (0 when unparseable). */
export function parseActionTime(raw: string): number {
  const t = String(raw ?? '').trim();
  const m = /^(?:T#)?(\d+(?:\.\d+)?)\s*(MS|S|MIN|H)?$/i.exec(t);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const unit = (m[2] || 'S').toUpperCase();
  if (unit === 'MS') return n / 1000;
  if (unit === 'MIN') return n * 60;
  if (unit === 'H') return n * 3600;
  return n;
}

/** Parse a structured Action row's state into the live variable value it drives.
 *  1/0 and numeric states become numbers; common boolean words map to 1/0;
 *  any other named state (OPEN, RUN…) is truthy. Relational hints ("> 0")
 *  are not absolute values and return undefined. An empty state means ON (1). */
export function actionRowValue(raw: unknown): number | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return 1;
  if (s === '1' || s === 'ON' || s === 'TRUE' || s === 'YES' || s === 'VRAI' || s === '↑') return 1;
  if (s === '0' || s === 'OFF' || s === 'FALSE' || s === 'NO' || s === 'FAUX' || s === '↓') return 0;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (/^(>=|<=|==|!=|<>|=|>|<)/.test(s)) return undefined;
  return 1;
}

/** Symbols assigned by an action's structured rows (uppercase, unique). */
function actionRowSymbols(a: CompiledAction): string[] {
  const rows = Array.isArray(a.node?.data?.actions) ? a.node.data.actions : [];
  const out = new Set<string>();
  for (const row of rows) {
    const name = String(row?.symbol ?? '').trim().toUpperCase();
    if (name) out.add(name);
  }
  return [...out];
}

/** Live values driven by currently active structured Action rows.
 *  Each action's `data.actions` entries assign `symbol = state`; later active
 *  rows win when several actions target the same symbol. Legacy actions with
 *  no rows produce no assignments. */
export function activeActionOutputs(actions: CompiledAction[], state: SimState | null): SimInputs {
  const out: SimInputs = {};
  if (!state) return out;
  for (const a of actions) {
    if (!state.actions.get(a.id)?.on) continue;
    const rows = Array.isArray(a.node?.data?.actions) ? a.node.data.actions : [];
    for (const row of rows) {
      const name = String(row?.symbol ?? '').trim().toUpperCase();
      if (!name) continue;
      const value = actionRowValue(row?.state);
      if (value !== undefined) out[name] = value;
    }
  }
  return out;
}

/** Effective live inputs for the simulator: active action assignments overlay
 *  the user's manual values, except for symbols the user explicitly edited
 *  since that action output last changed. */
export function effectiveSimInputs(
  base: SimInputs,
  outputs: SimInputs,
  overrides?: ReadonlySet<string> | null,
): SimInputs {
  const out: SimInputs = { ...base };
  for (const [name, value] of Object.entries(outputs)) {
    if (overrides?.has(name)) continue;
    out[name] = value;
  }
  return out;
}

export function evaluateActions(
  compiled: CompiledAction[],
  prevActive: Set<string>,
  nextActive: Set<string>,
  state: Map<string, { on: boolean; elapsed: number; latched: boolean }>,
  inputs: SimInputs,
  dt: number,
): ActionEvalResult {
  const next = new Map<string, { on: boolean; elapsed: number; latched: boolean }>();
  const triggeredStored: string[] = [];
  for (const a of compiled) {
    const prev = state.get(a.id) || { on: false, elapsed: 0, latched: false };
    const isActive = a.owner ? nextActive.has(a.owner) : false;
    const wasActive = a.owner ? prevActive.has(a.owner) : false;
    const rising = isActive && !wasActive;
    const falling = !isActive && wasActive;

    let on = false;
    let elapsed = prev.elapsed;
    let latched = prev.latched;

    if (!isActive) {
      elapsed = 0;
    } else if (!wasActive) {
      elapsed = 0; // rising edge restarts the timer this tick
    } else {
      // Round to microseconds so repeated 0.1 s ticks land exactly on timers.
      elapsed = Math.round((prev.elapsed + dt) * 1e6) / 1e6;
    }

    switch (a.kind) {
      case 'pulse':
        on = rising;
        break;
      case 'set':
        if (rising) {
          latched = true;
          triggeredStored.push(a.id);
        }
        on = latched;
        break;
      case 'reset':
        // Stored on step deactivation (IEC 60848 "memorizada a la desactivación").
        if (falling) {
          latched = true;
          triggeredStored.push(a.id);
        }
        on = latched;
        break;
      case 'delayed':
        on = isActive && elapsed >= a.timeS;
        break;
      case 'limited':
        on = isActive && elapsed < a.timeS;
        break;
      case 'conditional':
        on = isActive && evalCond(a.cond, inputs);
        break;
      case 'continuous':
      default:
        on = isActive;
        break;
    }
    next.set(a.id, { on, elapsed, latched });
  }

  // Stored assignments (set on activation / reset on deactivation): the latest
  // trigger clears an older stored assignment on a shared symbol. If several
  // trigger on the same tick, later document order wins.
  for (const id of triggeredStored) {
    const a = compiled.find((x) => x.id === id);
    if (!a) continue;
    const syms = new Set(actionRowSymbols(a));
    if (!syms.size) continue;
    for (const b of compiled) {
      if (b.id === id || (b.kind !== 'set' && b.kind !== 'reset')) continue;
      const st = next.get(b.id);
      if (!st?.latched) continue;
      if (actionRowSymbols(b).some((s) => syms.has(s))) {
        st.latched = false;
        st.on = false;
      }
    }
    const own = next.get(id);
    if (own) {
      own.latched = true;
      own.on = true;
    }
  }

  // Conflict detection: same output label, different owners, both on.
  const conflicts: string[] = [];
  const byLabel = new Map<string, Array<{ id: string; owner: string | null }>>();
  for (const a of compiled) {
    const st = next.get(a.id);
    if (!st?.on) continue;
    const label = String(a.node?.data?.label ?? '').trim();
    if (!label) continue;
    byLabel.set(label, [...(byLabel.get(label) || []), { id: a.id, owner: a.owner }]);
  }
  for (const group of byLabel.values()) {
    const owners = new Set(group.map((g) => g.owner));
    if (group.length > 1 && owners.size > 1) conflicts.push(...group.map((g) => g.id));
  }
  return { next, conflicts };
}