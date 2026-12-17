// Action execution (WS2.4): given the active-step situation before and after a
// tick, evaluate each action's output. IEC 60848 semantics, simplified:
//   continuous  — on while the owning step is active
//   pulse       — on for exactly one tick, on the step's rising edge
//   set         — latches on when the step activates (stays until a reset fires)
//   reset       — latches off when the step activates
//   delayed     — on N seconds after the step becomes active
//   limited     — on while the step is active, but off again after N seconds
//   conditional — on while the step is active AND the extra condition holds
//
// Conflicts are not resolved: any output label driven by active actions with
// different owning steps is reported (the UI paints it red).

import { evalCond, parseCondition } from './conditions';
import type { SimInputs } from './state';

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

export function evaluateActions(
  compiled: CompiledAction[],
  prevActive: Set<string>,
  nextActive: Set<string>,
  state: Map<string, { on: boolean; elapsed: number; latched: boolean }>,
  inputs: SimInputs,
  dt: number,
): ActionEvalResult {
  const next = new Map<string, { on: boolean; elapsed: number; latched: boolean }>();
  for (const a of compiled) {
    const prev = state.get(a.id) || { on: false, elapsed: 0, latched: false };
    const isActive = a.owner ? nextActive.has(a.owner) : false;
    const wasActive = a.owner ? prevActive.has(a.owner) : false;
    const rising = isActive && !wasActive;

    let on = false;
    let elapsed = prev.elapsed;
    let latched = prev.latched;

    if (!isActive) {
      elapsed = 0;
    } else if (!wasActive) {
      elapsed = 0; // rising edge restarts the timer this tick
    } else {
      elapsed = prev.elapsed + dt;
    }

    switch (a.kind) {
      case 'pulse':
        on = rising;
        break;
      case 'set':
        if (rising) latched = true;
        on = latched;
        break;
      case 'reset':
        if (rising) latched = false;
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