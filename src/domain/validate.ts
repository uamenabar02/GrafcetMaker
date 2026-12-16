import {
  GrafcetFile,
  GNode,
  isActionType,
  isStepType,
  isTransitionType,
  nodeSize,
} from './model';
import type { DictKey } from './i18n';

export interface Issue {
  nodeId: string;
  code:
    | 'missingBelow'
    | 'missingAbove'
    | 'noInitial'
    | 'duplicateStep'
    | 'actionNoStep'
    | 'unreachable'
    | 'multipleInitial'
    | 'unpairedJump'
    | 'enclosingNoBox'
    | 'macroMissingES'
    | 'forcedUnknown'
    | 'emptyCondition'
    | 'badCondition'
    | 'duplicateCondition'
    | 'undefinedSymbol'
    | 'unusedSymbol'
    | 'duplicateAddress'
    | 'badStepRef'
    | 'badActionTime';
  label?: string;
  level?: 'error' | 'warning';
}

// ---- PLC symbol analysis ---------------------------------------------------
// Receptivities in real diagrams mix formal expressions ("NO PP1 OR PP2")
// with natural-language phrases ("C2 - VERTICAL IS UP"). Only *symbol-shaped*
// identifiers (containing a digit or underscore) are considered, and an
// unknown one is only flagged when the text is a formal context: it contains
// a known symbol, or it consists of a single identifier.

const COND_KEYWORDS = new Set(['AND', 'OR', 'NOT', 'XOR', 'NO', 'YES', 'TRUE', 'FALSE', 'VRAI', 'FAUX']);

function cleanConditionText(text: string): string {
  return text
    .replace(/T#[\d:.]+(?:MS|MIN|S|H)?/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:MS|MIN|S|H)\b/gi, ' ')
    .replace(/[A-Za-z_][A-Za-z0-9_.]*\s*\(/g, ' '); // function calls
}

/** Symbol-shaped identifiers (uppercased) in a text, keywords/step-refs excluded. */
export function extractIdentifiers(text: string): string[] {
  const clean = cleanConditionText(text).toUpperCase();
  const toks = clean.match(/[A-Z_][A-Z0-9_.]*/g) || [];
  const out: string[] = [];
  for (const raw of toks) {
    const t = raw.replace(/\.+$/, '');
    if (!t || COND_KEYWORDS.has(t) || /^X[A-Z0-9_]+$/.test(t)) continue;
    if (!/[_0-9]/.test(t)) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** Step references like X10 / XM1 appearing in a text (uppercased). */
export function extractStepRefs(text: string): string[] {
  const clean = cleanConditionText(text).toUpperCase();
  const refs: string[] = [];
  for (const m of clean.matchAll(/\bX([A-Z0-9_]+)/g)) {
    const full = `X${m[1].replace(/\.+$/, '')}`;
    if (full.length > 1 && !refs.includes(full)) refs.push(full);
  }
  return refs;
}

/** Lightweight structural validation mirroring grafcet.io's messages:
 *  "Falta una conexión abajo en la transición «30»." etc. */
export function validateDiagram(file: GrafcetFile): Issue[] {
  const issues: Issue[] = [];
  const nodes = file.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, GNode[]>();
  const into = new Map<string, GNode[]>();
  for (const e of file.edges || []) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) continue;
    out.set(e.source, [...(out.get(e.source) || []), t]);
    into.set(e.target, [...(into.get(e.target) || []), s]);
  }

  const labelOf = (n?: GNode) => (n ? String(n.data?.label ?? '') : '');

  if (!nodes.some((n) => n.type === 'initialStep')) {
    issues.push({ nodeId: nodes[0]?.id || '', code: 'noInitial' });
  }

  const seenSteps = new Map<string, string>();
  for (const n of nodes) {
    const lbl = labelOf(n);
    if (isStepType(n.type) && lbl) {
      if (seenSteps.has(lbl)) issues.push({ nodeId: n.id, code: 'duplicateStep', label: lbl });
      else seenSteps.set(lbl, n.id);
    }
    if (isTransitionType(n.type)) {
      // "Missing connection" = no line physically touching that side of the
      // bar (either direction), matching what the user sees on canvas and
      // in the Connections view — direction is shown there, not judged here.
      const topTouched = (file.edges || []).some(
        (e) =>
          (e.source === n.id && e.sourceHandle === 'top') ||
          (e.target === n.id && e.targetHandle === 'top'),
      );
      const bottomTouched = (file.edges || []).some(
        (e) =>
          (e.source === n.id && e.sourceHandle === 'bottom') ||
          (e.target === n.id && e.targetHandle === 'bottom'),
      );
      if (n.type !== 'pitTransition' && !bottomTouched)
        issues.push({ nodeId: n.id, code: 'missingBelow', label: lbl });
      if (n.type !== 'startTransition' && !topTouched)
        issues.push({ nodeId: n.id, code: 'missingAbove', label: lbl });
    }
    if (isStepType(n.type)) {
      const outs = out.get(n.id) || [];
      const hasSeqOut = outs.some((t) => !isActionType(t.type));
      if (!hasSeqOut && outs.length === 0)
        issues.push({ nodeId: n.id, code: 'missingBelow', label: lbl });
    }
    if (isActionType(n.type)) {
      const ins = into.get(n.id) || [];
      if (!ins.some((s) => isStepType(s.type) || isActionType(s.type)))
        issues.push({ nodeId: n.id, code: 'actionNoStep', label: lbl });
    }
  }

  const allEdges = file.edges || [];
  const isDiv = (t: string) => t.includes('Split') || t.includes('Join') || t === 'andNode' || t === 'orNode';

  // Multiple initial steps (all but the first are suspicious).
  const initials = nodes.filter((n) => n.type === 'initialStep');
  for (const extra of initials.slice(1)) {
    issues.push({ nodeId: extra.id, code: 'multipleInitial', label: labelOf(extra), level: 'warning' });
  }

  // Unreachable sequence nodes: BFS from initial steps + source transitions.
  // GRAFCET edges are often authored against the evolution direction
  // (feedback/convergence lines), so connectivity is UNDIRECTED here —
  // a step is unreachable only if no line connects it to the main component.
  const sources = nodes.filter((n) => n.type === 'initialStep' || n.type === 'startTransition');
  if (sources.length) {
    const adj = new Map<string, string[]>();
    for (const e of allEdges) {
      adj.set(e.source, [...(adj.get(e.source) || []), e.target]);
      adj.set(e.target, [...(adj.get(e.target) || []), e.source]);
    }
    const seen = new Set<string>(sources.map((n) => n.id));
    const q = sources.map((n) => n.id);
    for (let i = 0; i < q.length; i++) {
      for (const nxt of adj.get(q[i]) || []) {
        if (!seen.has(nxt)) { seen.add(nxt); q.push(nxt); }
      }
    }
    for (const n of nodes) {
      const seq = isStepType(n.type) || isTransitionType(n.type) || isDiv(n.type);
      if (seq && !seen.has(n.id)) {
        issues.push({ nodeId: n.id, code: 'unreachable', label: labelOf(n), level: 'warning' });
      }
    }
  }

  // Unpaired jump markers (startLoop <-> endLoop with same marker).
  const markerOf = (n: GNode) => String(n.data?.marker ?? n.data?.label ?? '').trim();
  const starts = nodes.filter((n) => n.type === 'startLoop');
  const ends = nodes.filter((n) => n.type === 'endLoop');
  for (const s of starts) {
    const m = markerOf(s);
    if (m && !ends.some((e) => markerOf(e) === m))
      issues.push({ nodeId: s.id, code: 'unpairedJump', label: m, level: 'error' });
  }
  for (const e of ends) {
    const m = markerOf(e);
    if (m && !starts.some((s) => markerOf(s) === m))
      issues.push({ nodeId: e.id, code: 'unpairedJump', label: m, level: 'error' });
  }

  // Enclosing steps without any encapsulation box.
  const enclosings = nodes.filter((n) => n.type === 'enclosingStep');
  if (enclosings.length && !nodes.some((n) => n.type === 'boxNode')) {
    for (const n of enclosings)
      issues.push({ nodeId: n.id, code: 'enclosingNoBox', label: labelOf(n), level: 'warning' });
  }

  // Macro-steps missing their E/S entry/exit steps.
  const stepLabels = new Set(
    nodes.filter((n) => isStepType(n.type)).map((n) => labelOf(n).trim()),
  );
  for (const n of nodes) {
    if (n.type !== 'macroStep') continue;
    const m = /^M(.+)$/.exec(labelOf(n).trim());
    if (!m) continue;
    if (!stepLabels.has(`E${m[1]}`) || !stepLabels.has(`S${m[1]}`))
      issues.push({ nodeId: n.id, code: 'macroMissingES', label: labelOf(n), level: 'warning' });
  }

  // Forced commands targeting unknown encapsulation boxes.
  const boxNames = new Set(
    nodes.filter((n) => n.type === 'boxNode').map((n) => String(n.data?.bottomLabel || '').trim()),
  );
  for (const n of nodes) {
    if (n.type !== 'forcedCommand') continue;
    const target = /^([A-Za-z0-9_]+)/.exec(labelOf(n).trim())?.[1];
    if (target && !boxNames.has(target))
      issues.push({ nodeId: n.id, code: 'forcedUnknown', label: labelOf(n), level: 'warning' });
  }

  // Transition condition sanity: empty or unbalanced parentheses.
  for (const n of nodes) {
    if (!isTransitionType(n.type)) continue;
    const cond = labelOf(n).trim();
    if (!cond) {
      issues.push({ nodeId: n.id, code: 'emptyCondition', label: String(n.data?.comment || ''), level: 'warning' });
      continue;
    }
    let depth = 0;
    let bad = false;
    for (const ch of cond) {
      if (ch === '(') depth++;
      if (ch === ')') { depth--; if (depth < 0) bad = true; }
    }
    if (bad || depth !== 0)
      issues.push({ nodeId: n.id, code: 'badCondition', label: cond, level: 'warning' });
  }

  // Duplicate conditions fed by the same predecessor (OR-conflict risk):
  // two transitions that can fire simultaneously from the same step/divergence.
  const byPredAndCond = new Map<string, GNode[]>();
  for (const n of nodes) {
    if (!isTransitionType(n.type)) continue;
    const cond = labelOf(n).trim().replace(/\s+/g, ' ').toLowerCase();
    if (!cond) continue;
    const preds = (into.get(n.id) || []).map((p) => p.id).sort().join(',');
    const key = `${preds}|${cond}`;
    byPredAndCond.set(key, [...(byPredAndCond.get(key) || []), n]);
  }
  for (const group of byPredAndCond.values()) {
    for (const extra of group.slice(1)) {
      issues.push({ nodeId: extra.id, code: 'duplicateCondition', label: labelOf(extra), level: 'warning' });
    }
  }

  // Delayed/limited actions need a parseable time.
  for (const n of nodes) {
    if (!isActionType(n.type)) continue;
    const at = String(n.data?.actionType || 'continuous');
    if (at !== 'delayed' && at !== 'limited') continue;
    const t = String(n.data?.time || '').trim();
    if (!/^(T#)?\d+(?:\.\d+)?\s*(MS|S|MIN|H)?$/i.test(t) && !/^\d+\s*(MS|S|MIN|H)$/i.test(t))
      issues.push({ nodeId: n.id, code: 'badActionTime', label: labelOf(n), level: 'warning' });
  }

  // ---- PLC symbol consistency (only when the diagram has an I/O table) ----
  const symbols = (file.meta?.symbols || []).filter((s) => s.name.trim());
  if (symbols.length) {
    const symUpper = new Map(symbols.map((s) => [s.name.trim().toUpperCase(), s]));
    const stepLabels = new Set(
      nodes
        .filter((n) => isStepType(n.type))
        .map((n) => labelOf(n).trim().toUpperCase())
        .filter(Boolean),
    );
    const reportedUndef = new Set<string>();
    const checkText = (nodeId: string, text: string) => {
      if (!text?.trim()) return;
      for (const ref of extractStepRefs(text)) {
        if (!stepLabels.has(ref.slice(1)) && !symUpper.has(ref))
          issues.push({ nodeId, code: 'badStepRef', label: ref, level: 'warning' });
      }
      const idents = extractIdentifiers(text);
      if (!idents.length) return;
      const trimmed = text.trim().toUpperCase().replace(/\.+$/, '');
      const isSingle = idents.length === 1 && trimmed === idents[0];
      const formal = isSingle || idents.some((i) => symUpper.has(i));
      if (!formal) return; // descriptive/natural-language text: stay silent
      for (const ident of idents) {
        if (symUpper.has(ident)) continue;
        const key = `${nodeId}|${ident}`;
        if (reportedUndef.has(key)) continue;
        reportedUndef.add(key);
        issues.push({ nodeId, code: 'undefinedSymbol', label: ident, level: 'warning' });
      }
    };
    for (const n of nodes) {
      if (isTransitionType(n.type)) {
        checkText(n.id, String(n.data?.label || ''));
        const c = String(n.data?.comment || '');
        if (c && c !== String(n.data?.label || '')) checkText(n.id, c);
      } else if (isActionType(n.type)) {
        checkText(n.id, String(n.data?.condition || ''));
        checkText(n.id, labelOf(n));
      }
    }
    // Unused symbols: name never appears as a token in any diagram text.
    const allTokens = new Set<string>();
    for (const n of nodes) {
      const txt = [n.data?.label, n.data?.comment, n.data?.condition].filter(Boolean).join(' ');
      for (const t of txt.toUpperCase().match(/[A-Z_][A-Z0-9_.]*/g) || []) allTokens.add(t.replace(/\.+$/, ''));
    }
    for (const s of symbols) {
      if (!allTokens.has(s.name.trim().toUpperCase()))
        issues.push({ nodeId: nodes[0]?.id || '', code: 'unusedSymbol', label: s.name.trim(), level: 'warning' });
    }
    // Duplicate PLC addresses.
    const byAddr = new Map<string, typeof symbols>();
    for (const s of symbols) {
      const a = s.address.trim().toUpperCase().replace(/\s+/g, '');
      if (!a) continue;
      byAddr.set(a, [...(byAddr.get(a) || []), s]);
    }
    for (const [addr, group] of byAddr) {
      for (const extra of group.slice(1))
        issues.push({
          nodeId: nodes[0]?.id || '',
          code: 'duplicateAddress',
          label: `${extra.name.trim()} — ${addr}`,
          level: 'warning',
        });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Spine-based tidy layout.
//
// Every sequence symbol connects on a vertical "spine" line:
//   step / initial / enclosing / macro : spine at x+30 (60px box centre)
//   transition                         : spine at x+30 (30px from bar left)
//   divergence (split/join)            : entry/exit handle at bar left (x+0),
//                                        branch handles at x + offset
// Aligning spines (not box centres) is what makes arrows perfectly vertical.
// ---------------------------------------------------------------------------

const isDivergence = (t: string) =>
  t.includes('Split') || t.includes('Join') || t === 'andNode' || t === 'orNode';
const isJoin = (t: string) => t.includes('Join');
const isLoopish = (t: string) => t === 'loopNode' || t === 'startLoop' || t === 'endLoop';

function spineOffset(n: GNode): number {
  if (isDivergence(n.type)) return 0;
  if (n.type === 'loopNode') return 12;
  if (n.type === 'startLoop' || n.type === 'endLoop') return 24;
  return 30; // steps (60 wide, centre) and transitions (spine at +30)
}

export function layoutDiagram(file: GrafcetFile): GrafcetFile {
  const nodes = file.nodes.map((n) => ({ ...n, position: { ...n.position }, data: { ...n.data } }));
  const edges = (file.edges || []).map((e) => ({ ...e }));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const isActionEdge = (e: (typeof edges)[number]) =>
    isActionType(byId.get(e.source)?.type || '') || isActionType(byId.get(e.target)?.type || '');
  const isUpward = (e: (typeof edges)[number]) => e.sourceHandle === 'top' && e.targetHandle === 'bottom';
  const rankable = (n?: GNode) =>
    !!n && (isStepType(n.type) || isTransitionType(n.type) || isDivergence(n.type));

  // Longest-path ranks (feedback/upward and loop edges excluded so cycles
  // don't push everything downwards).
  const rankEdges = edges.filter(
    (e) => !isActionEdge(e) && !isUpward(e) && rankable(byId.get(e.source)) && rankable(byId.get(e.target)),
  );
  // BFS levels from sources (cycle-safe: first visit wins, so feedback loops
  // don't inflate ranks the way longest-path relaxation does).
  const rank = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const e of rankEdges) adj.set(e.source, [...(adj.get(e.source) || []), e.target]);
  const rankables = nodes.filter((n) => rankable(n));
  const indeg = new Map<string, number>(rankables.map((n) => [n.id, 0]));
  for (const e of rankEdges) indeg.set(e.target, (indeg.get(e.target) || 0) + 1);
  const byX = [...rankables].sort((a, b) => a.position.x - b.position.x);
  const queue: string[] = byX.filter((n) => (indeg.get(n.id) || 0) === 0).map((n) => n.id);
  for (const id of queue) rank.set(id, 0);
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    for (const nxt of adj.get(cur) || []) {
      if (!rank.has(nxt)) {
        rank.set(nxt, (rank.get(cur) || 0) + 1);
        queue.push(nxt);
      }
    }
  }
  // Disconnected leftovers: seed BFS from each remaining component.
  for (const n of byX) {
    if (rank.has(n.id)) continue;
    rank.set(n.id, 0);
    const q = [n.id];
    for (let qi = 0; qi < q.length; qi++) {
      for (const nxt of adj.get(q[qi]) || []) {
        if (!rank.has(nxt)) {
          rank.set(nxt, (rank.get(q[qi]) || 0) + 1);
          q.push(nxt);
        }
      }
    }
  }

  const CENTER_X = 620;
  const COL = 520; // wide enough for action boxes (~340px) in the left column
  const ROW = 100; // step→transition→step pitch ≈200, like grafcet.io diagrams
  const spineOf = new Map<string, number>();

  // 1) Non-divergence sequence nodes: spread columns within each rank.
  const groups = new Map<number, GNode[]>();
  for (const n of nodes) {
    if (!rankable(n) || isDivergence(n.type)) continue;
    const r = rank.get(n.id) || 0;
    groups.set(r, [...(groups.get(r) || []), n]);
  }
  for (const [r, group] of groups) {
    group.sort((a, b) => a.position.x - b.position.x);
    const totalW = (group.length - 1) * COL;
    group.forEach((n, i) => {
      const spine = Math.round(CENTER_X - totalW / 2 + i * COL);
      spineOf.set(n.id, spine);
      n.position.x = spine - spineOffset(n);
      n.position.y = 100 + r * ROW;
    });
  }

  // 2) Divergences: left edge on the single-side spine, width stretched to
  //    the furthest branch spine, edge handles rewritten to match.
  for (const n of nodes) {
    if (!isDivergence(n.type)) continue;
    const r = rank.get(n.id) || 0;
    const incoming = edges.filter((e) => e.target === n.id && !isActionEdge(e));
    const outgoing = edges.filter((e) => e.source === n.id && !isActionEdge(e));
    const join = isJoin(n.type);
    const singleSide = join ? outgoing : incoming;
    const branchSide = join ? incoming : outgoing;
    const singleSpine = singleSide.map((e) => spineOf.get(join ? e.target : e.source)).find((v) => v !== undefined);
    const branchSpines = branchSide
      .map((e) => spineOf.get(join ? e.source : e.target))
      .filter((v): v is number => v !== undefined);
    // Left edge at the leftmost connected spine (ALL neighbours, both sides)
    // so every rewritten handle offset is >= 0 — grafcet.io style: the
    // through-spine continues into the first branch.
    const allNeighborSpines = [...incoming, ...outgoing]
      .map((e) => spineOf.get(e.target === n.id ? e.source : e.target))
      .filter((v): v is number => v !== undefined);
    const candidates = [...allNeighborSpines, singleSpine, ...branchSpines].filter(
      (v): v is number => v !== undefined,
    );
    const divX = Math.round(candidates.length ? Math.min(...candidates) : CENTER_X);
    const width = Math.max(
      200,
      candidates.length ? Math.round(Math.max(...candidates) - divX) : nodeSize(n).w,
    );
    n.position.x = divX;
    n.position.y = 100 + r * ROW;
    n.data.width = width;
    n.width = width;
    spineOf.set(n.id, divX);
    for (const e of incoming) {
      const s = spineOf.get(e.source);
      if (s !== undefined) e.targetHandle = `handle-${Math.max(0, Math.round((s - divX) / 10))}`;
    }
    for (const e of outgoing) {
      const s = spineOf.get(e.target);
      if (s !== undefined) e.sourceHandle = `source-${Math.max(0, Math.round((s - divX) / 10))}`;
    }
  }

  // 3) Actions / forced commands pinned right of their step (or chained),
  //    aligning BOX centres (action box centre = node.y+60, forced = +28).
  const posOf = (id: string) => {
    const n = byId.get(id);
    return n ? { x: n.position.x, y: n.position.y, w: nodeSize(n).w, h: nodeSize(n).h, type: n.type } : null;
  };
  const boxCenterOffset = (type: string) => (type === 'action' ? 60 : 28);
  // Owner incoming edge per action: a step source wins over an action source
  // (shared actions exist in real files); first edge wins ties.
  const ownerOf = new Map<string, (typeof edges)[number]>();
  const ownerScore = (e: (typeof edges)[number]) => {
    const s = byId.get(e.source);
    if (!s) return -1;
    if (isStepType(s.type)) return 2;
    if (isActionType(s.type)) return 1;
    return 0;
  };
  for (const e of edges) {
    const t = byId.get(e.target);
    if (!t || !isActionType(t.type)) continue;
    const cur = ownerOf.get(t.id);
    if (!cur || ownerScore(e) > ownerScore(cur)) ownerOf.set(t.id, e);
  }
  for (const [targetId, e] of ownerOf) {
    const t = byId.get(targetId);
    const s = posOf(e.source);
    if (!t || !s) continue;
    const tw = nodeSize(t).w;
    // Chained-from-the-left edges (sourceHandle 'left' -> targetHandle 'right')
    // place the target on the owner's left; everything else on its right.
    t.position.x =
      e.sourceHandle === 'left' && e.targetHandle === 'right'
        ? Math.round(s.x - tw - 30)
        : Math.round(s.x + s.w + 30);
    const sourceCenterY = s.type === 'action' ? s.y + 60 : s.y + s.h / 2;
    t.position.y = Math.round(sourceCenterY - boxCenterOffset(t.type));
  }

  // 4) Keep annotations attached: text nodes follow their nearest sequence
  //    node; encapsulation boxes follow the average delta of contained nodes.
  const origPos = new Map((file.nodes || []).map((n) => [n.id, n.position]));
  const deltaOf = (id: string) => {
    const o = origPos.get(id);
    const n = byId.get(id);
    return o && n ? { dx: n.position.x - o.x, dy: n.position.y - o.y } : { dx: 0, dy: 0 };
  };
  const seqNodes = nodes.filter(
    (n) => isStepType(n.type) || isTransitionType(n.type) || isDivergence(n.type),
  );
  const centerOf = (n: GNode, useOrig: boolean) => {
    const p = useOrig ? origPos.get(n.id) || n.position : n.position;
    const s = nodeSize(n);
    return { x: p.x + s.w / 2, y: p.y + s.h / 2 };
  };
  for (const n of nodes) {
    if (n.type === 'text') {
      const c = centerOf(n, true);
      let best: GNode | null = null;
      let bestD = Infinity;
      for (const s of seqNodes) {
        const sc = centerOf(s, true);
        const d = (sc.x - c.x) ** 2 + (sc.y - c.y) ** 2;
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best) {
        const d = deltaOf(best.id);
        n.position.x = Math.round(n.position.x + d.dx);
        n.position.y = Math.round(n.position.y + d.dy);
      }
    } else if (n.type === 'boxNode') {
      const o = origPos.get(n.id);
      if (!o) continue;
      const bs = nodeSize(n);
      const contained = seqNodes.filter((s) => {
        const c = centerOf(s, true);
        return c.x >= o.x && c.x <= o.x + bs.w && c.y >= o.y && c.y <= o.y + bs.h;
      });
      if (contained.length) {
        const avg = contained.reduce(
          (acc, s) => {
            const d = deltaOf(s.id);
            return { dx: acc.dx + d.dx, dy: acc.dy + d.dy };
          },
          { dx: 0, dy: 0 },
        );
        n.position.x = Math.round(n.position.x + avg.dx / contained.length);
        n.position.y = Math.round(n.position.y + avg.dy / contained.length);
      }
    }
  }

  return { ...file, nodes, edges };
}

export const issueText = (lang: 'es' | 'en', issue: Issue, tr: (k: DictKey) => string): string => {
  const q = lang === 'es' ? '«' : '"';
  const q2 = lang === 'es' ? '»' : '"';
  switch (issue.code) {
    case 'missingBelow':
      return `${tr('missingBelow')} ${lang === 'es' ? 'en' : 'on'} ${q}${issue.label || ''}${q2}.`;
    case 'missingAbove':
      return `${tr('missingAbove')} ${lang === 'es' ? 'en' : 'on'} ${q}${issue.label || ''}${q2}.`;
    case 'duplicateStep':
      return `${tr('duplicateStep')} ${q}${issue.label || ''}${q2}.`;
    case 'actionNoStep':
      return `${tr('actionNoStep')}${issue.label ? ` ${q}${issue.label}${q2}` : ''}.`;
    case 'noInitial':
      return `${tr('noInitial')}.`;
    default:
      return `${tr(issue.code as DictKey)}${issue.label ? ` ${q}${issue.label}${q2}` : ''}.`;
  }
};
