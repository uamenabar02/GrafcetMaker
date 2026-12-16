import { isActionType, isStepType, isTransitionType } from './model';

// Which intermediate elements to insert when splitting an existing edge
// src → dst (grafcet.io-style pair insertion). Spine edges alternate
// step/transition, so inserting between unlike spine neighbours yields the
// missing pair; action edges gain a chained action; divergence edges gain
// the single bridging element.
type Cat = 'step' | 'transition' | 'action' | 'divergence' | 'other';

function cat(t: string): Cat {
  if (isStepType(t)) return 'step';
  if (isTransitionType(t)) return 'transition';
  if (isActionType(t)) return 'action';
  if (t.includes('Split') || t.includes('Join') || t === 'andNode' || t === 'orNode') return 'divergence';
  return 'other';
}

export function insertionChain(srcType: string, dstType: string): string[] {
  const s = cat(srcType);
  const d = cat(dstType);
  if (s === 'step' && d === 'transition') return ['transition', 'step'];
  if (s === 'transition' && d === 'step') return ['step', 'transition'];
  if (s === 'step' && d === 'step') return ['transition'];
  if (s === 'transition' && d === 'transition') return ['step'];
  if (s === 'action' && d === 'action') return ['action'];
  if (s === 'step' && d === 'action') return ['action'];
  if (s === 'action' && d === 'step') return ['transition', 'step'];
  if (s === 'action' && d === 'transition') return ['step'];
  if (s === 'transition' && d === 'action') return ['step', 'action'];
  if (s === 'divergence' || d === 'divergence') {
    if (d === 'step') return ['transition'];
    if (d === 'transition') return ['step'];
    if (s === 'step') return ['transition'];
    if (s === 'transition') return ['step'];
    return ['step'];
  }
  if (s === 'action') return ['action'];
  if (s === 'step') return ['transition'];
  if (s === 'transition') return ['step'];
  return ['transition'];
}

/**
 * Chains offered in the insert chooser: the canonical pair first, then the
 * single elements the user may prefer (no guessing — the user always picks).
 */
export function insertionOptions(srcType: string, dstType: string): string[][] {
  const opts: string[][] = [insertionChain(srcType, dstType)];
  const push = (c: string[]) => {
    if (!opts.some((o) => o.join('+') === c.join('+'))) opts.push(c);
  };
  const s = cat(srcType);
  const d = cat(dstType);
  if (s === 'step' && d === 'transition') {
    push(['transition']);
    push(['step']);
  } else if (s === 'transition' && d === 'step') {
    push(['step']);
    push(['transition']);
  } else if (s === 'step' && d === 'step') {
    push(['step']);
  } else if (s === 'transition' && d === 'transition') {
    push(['transition']);
  } else if (s === 'action' && d === 'step') {
    push(['transition']);
    push(['step']);
  } else if (s === 'action' && d === 'transition') {
    push(['transition']);
  } else if (s === 'transition' && d === 'action') {
    push(['step']);
    push(['action']);
  } else if (s === 'divergence' || d === 'divergence') {
    if (d === 'step') push(['step']);
    if (d === 'transition') push(['transition']);
    if (s === 'step' && d === 'divergence') push(['step']);
    if (s === 'transition' && d === 'divergence') push(['transition']);
  }
  return opts;
}
