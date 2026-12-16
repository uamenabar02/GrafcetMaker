import {
  GrafcetFile,
  GNode,
  TitleBlock,
  diagramBBox,
  divergenceKind,
  isActionType,
  isStepType,
  isTransitionType,
  nodeSize,
} from '../domain/model';

export interface RenderOptions {
  transparent?: boolean;
  dotGrid?: boolean;
  padding?: number;
  titleBlock?: TitleBlock | null;
  forThumbnail?: boolean;
  widthPx?: number; // explicit output width (sets width/height attrs)
}

const INK = '#14161a';
const FONT = "'Segoe UI', 'Inter', Arial, Helvetica, sans-serif";

const esc = (v: any) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Position-based divergence handles `source-<n>` encode offset = n*10 (observed). */
function handlePoint(node: GNode, handle: string | undefined, isSource: boolean): { x: number; y: number } {
  const { w, h } = nodeSize(node);
  const cx = node.position.x + w / 2;
  const cy = node.position.y + h / 2;
  const hd = handle || '';
  const num = /(\d+)$/.exec(hd)?.[1];
  if ((hd.startsWith('source-') || hd.startsWith('handle-')) && num !== undefined) {
    const off = Number(num) * 10; // may exceed bar width in real grafcet.io files
    return { x: node.position.x + off, y: isSource ? node.position.y + h : node.position.y };
  }
  switch (hd) {
    case 'top':
      // transition handles sit on the bar at spine offset x+30 (grafcet.io geometry)
      return isTransitionType(node.type)
        ? { x: node.position.x + 30, y: cy }
        : { x: cx, y: node.position.y };
    case 'bottom':
      return isTransitionType(node.type)
        ? { x: node.position.x + 30, y: cy }
        : { x: cx, y: node.position.y + h };
    case 'left':
      return { x: node.position.x, y: cy };
    case 'right':
      return { x: node.position.x + w, y: cy };
    default:
      return { x: cx, y: cy };
  }
}

function edgePath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  verticalFirst: boolean,
  bend?: number,
): string {
  const f = typeof bend === 'number' ? bend : 0.5;
  if (verticalFirst) {
    const midY = Math.round(a.y + (b.y - a.y) * f);
    return `M ${a.x} ${a.y} L ${a.x} ${midY} L ${b.x} ${midY} L ${b.x} ${b.y}`;
  }
  const midX = Math.round(a.x + (b.x - a.x) * f);
  return `M ${a.x} ${a.y} L ${midX} ${a.y} L ${midX} ${b.y} L ${b.x} ${b.y}`;
}

function drawNode(n: GNode, transparent: boolean): string {
  const { w, h } = nodeSize(n);
  const x = n.position.x;
  const y = n.position.y;
  const d = n.data || {};
  const fill = transparent ? 'none' : '#ffffff';
  const label = esc(d.label ?? '');
  const parts: string[] = [];

  if (n.type === 'boxNode') {
    parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${INK}" stroke-width="2.5"/>`,
    );
    if (d.topLabel) parts.push(`<text x="${x + 10}" y="${y + 22}" font-size="15" fill="${INK}">${esc(d.topLabel)}</text>`);
    if (d.bottomLabel)
      parts.push(`<text x="${x + 10}" y="${y + h - 12}" font-size="15" fill="${INK}">${esc(d.bottomLabel)}</text>`);
    return parts.join('');
  }

  if (isStepType(n.type)) {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${INK}" stroke-width="2.5"/>`);
    if (n.type === 'initialStep')
      parts.push(`<rect x="${x + 5}" y="${y + 5}" width="${w - 10}" height="${h - 10}" fill="none" stroke="${INK}" stroke-width="2"/>`);
    if (n.type === 'enclosingStep') {
      parts.push(`<line x1="${x + 16}" y1="${y + 6}" x2="${x + 16}" y2="${y + h - 6}" stroke="${INK}" stroke-width="2"/>`);
      parts.push(`<line x1="${x + w - 16}" y1="${y + 6}" x2="${x + w - 16}" y2="${y + h - 6}" stroke="${INK}" stroke-width="2"/>`);
    }
    if (n.type === 'macroStep') {
      parts.push(`<line x1="${x + 6}" y1="${y + 16}" x2="${x + w - 6}" y2="${y + 16}" stroke="${INK}" stroke-width="2"/>`);
      parts.push(`<line x1="${x + 6}" y1="${y + h - 16}" x2="${x + w - 6}" y2="${y + h - 16}" stroke="${INK}" stroke-width="2"/>`);
    }
    parts.push(
      `<text x="${x + w / 2}" y="${y + h / 2}" font-size="17" text-anchor="middle" dominant-baseline="central" fill="${INK}">${label}</text>`,
    );
    return parts.join('');
  }

  if (isTransitionType(n.type)) {
    const cy = y + h / 2;
    parts.push(`<line x1="${x}" y1="${cy}" x2="${x + w}" y2="${cy}" stroke="${INK}" stroke-width="4"/>`);
    if (d.comment)
      parts.push(`<text x="${x - 10}" y="${cy}" font-size="15" text-anchor="end" dominant-baseline="central" fill="${INK}">${esc(d.comment)}</text>`);
    if (label)
      parts.push(`<text x="${x + w + 10}" y="${cy}" font-size="16" dominant-baseline="central" fill="${INK}">${label}</text>`);
    return parts.join('');
  }

  if (n.type === 'action' || n.type === 'forcedCommand') {
    // grafcet.io action geometry: box centre at node.y+60 (box top at +32);
    // forced commands fill their 56px node exactly.
    const boxY = n.type === 'action' ? y + 32 : y;
    const boxH = h;
    if (n.type === 'forcedCommand') {
      parts.push(`<rect x="${x}" y="${boxY}" width="${w}" height="${boxH}" fill="${fill}" stroke="${INK}" stroke-width="2.5"/>`);
      parts.push(`<rect x="${x + 5}" y="${boxY + 5}" width="${w - 10}" height="${boxH - 10}" fill="none" stroke="${INK}" stroke-width="1.8"/>`);
    } else {
      parts.push(`<rect x="${x}" y="${boxY}" width="${w}" height="${boxH}" rx="4" fill="${fill}" stroke="${INK}" stroke-width="2.5"/>`);
    }
    const at = d.actionType || 'continuous';
    if (at === 'set') parts.push(`<text x="${x + w / 2}" y="${boxY - 8}" font-size="16" text-anchor="middle" fill="${INK}">↑</text>`);
    if (at === 'reset') parts.push(`<text x="${x + w / 2}" y="${boxY + boxH + 20}" font-size="16" text-anchor="middle" fill="${INK}">↓</text>`);
    if ((at === 'delayed' || at === 'limited') && d.time)
      parts.push(`<text x="${x + 6}" y="${boxY - 8}" font-size="13" fill="${INK}">${esc(d.time)}</text>`);
    if (at === 'conditional' && d.condition)
      parts.push(`<text x="${x + w - 6}" y="${boxY - 8}" font-size="13" text-anchor="end" fill="${INK}">${esc(d.condition)}</text>`);
    parts.push(
      `<text x="${x + w / 2}" y="${boxY + boxH / 2}" font-size="16" text-anchor="middle" dominant-baseline="central" fill="${INK}">${label}</text>`,
    );
    return parts.join('');
  }

  if (n.type.includes('Split') || n.type.includes('Join') || n.type === 'andNode' || n.type === 'orNode') {
    const { and: isAnd } = divergenceKind(n.type);
    const cy = y + h / 2;
    if (isAnd) {
      parts.push(`<line x1="${x}" y1="${cy - 6}" x2="${x + w}" y2="${cy - 6}" stroke="${INK}" stroke-width="3"/>`);
      parts.push(`<line x1="${x}" y1="${cy + 6}" x2="${x + w}" y2="${cy + 6}" stroke="${INK}" stroke-width="3"/>`);
    } else {
      parts.push(`<line x1="${x}" y1="${cy}" x2="${x + w}" y2="${cy}" stroke="${INK}" stroke-width="3"/>`);
    }
    if (label) parts.push(`<text x="${x + w / 2}" y="${cy - 12}" font-size="13" text-anchor="middle" fill="${INK}">${label}</text>`);
    return parts.join('');
  }

  if (n.type === 'loopNode') {
    const cx = x + w / 2;
    parts.push(`<line x1="${cx}" y1="${y + h}" x2="${cx}" y2="${y + 14}" stroke="${INK}" stroke-width="2.5"/>`);
    parts.push(`<path d="M ${cx - 9} ${y + 16} L ${cx + 9} ${y + 16} L ${cx} ${y} Z" fill="${INK}"/>`);
    if (d.marker) parts.push(`<text x="${x + w + 6}" y="${y + h / 2}" font-size="14" dominant-baseline="central" fill="${INK}">${esc(d.marker)}</text>`);
    return parts.join('');
  }

  if (n.type === 'startLoop' || n.type === 'endLoop') {
    const cx = x + 30; // spine offset, matching editor handles
    const cy = y + h / 2;
    const down = n.type === 'startLoop';
    parts.push(`<line x1="${cx}" y1="${y + (down ? 0 : h)}" x2="${cx}" y2="${cy}" stroke="${INK}" stroke-width="2.5"/>`);
    if (down) parts.push(`<path d="M ${cx - 6} ${cy - 5} L ${cx + 6} ${cy - 5} L ${cx} ${cy + 5} Z" fill="${INK}"/>`);
    else parts.push(`<path d="M ${cx - 6} ${cy + 5} L ${cx + 6} ${cy + 5} L ${cx} ${cy - 5} Z" fill="${INK}"/>`);
    if (d.marker) parts.push(`<text x="${cx}" y="${down ? cy + 30 : cy - 26}" font-size="14" text-anchor="middle" fill="${INK}">${esc(d.marker)}</text>`);
    return parts.join('');
  }

  if (n.type === 'text') {
    const fs = Number(d.fontSize || 16);
    const weight = d.bold ? '700' : '400';
    String(d.label || '')
      .split('\n')
      .forEach((line, i) => {
        parts.push(`<text x="${x}" y="${y + fs + i * fs * 1.3}" font-size="${fs}" font-weight="${weight}" fill="${INK}">${esc(line)}</text>`);
      });
    return parts.join('');
  }

  // generic fallback box
  parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${INK}" stroke-width="2"/>`);
  if (label) parts.push(`<text x="${x + w / 2}" y="${y + h / 2}" font-size="15" text-anchor="middle" dominant-baseline="central" fill="${INK}">${label}</text>`);
  return parts.join('');
}

function drawTitleBlock(tb: TitleBlock, bbox: { x: number; y: number; w: number; h: number }): string {
  const w = 340;
  const h = 96;
  const x = bbox.x + bbox.w - w;
  const y = bbox.y + bbox.h - h;
  const rows: Array<[string, string]> = [
    ['Title', tb.title],
    ['Project', tb.project],
    ['Creator', tb.creator],
    ['Date', tb.date],
    ['Company', tb.company],
    ['Drawing no.', tb.filename],
  ];
  const lines = rows
    .map(
      ([k, v], i) =>
        `<text x="${x + 10}" y="${y + 20 + i * 14}" font-size="11" fill="${INK}"><tspan font-weight="700">${esc(k)}:</tspan> ${esc(v)}</text>`,
    )
    .join('');
  return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff" stroke="${INK}" stroke-width="2"/>${lines}</g>`;
}

/** Pure model → standalone SVG. Single source of truth for all raster/vector exports. */
export function renderSvg(file: GrafcetFile, opts: RenderOptions = {}): string {
  const nodes = file.nodes || [];
  const edges = file.edges || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pad = opts.padding ?? 40;
  const bb = diagramBBox(nodes);
  const vbX = bb.x - pad;
  const vbY = bb.y - pad;
  const vbW = bb.w + pad * 2 + (opts.titleBlock?.enabled ? 0 : 0);
  const vbH = bb.h + pad * 2 + (opts.titleBlock?.enabled ? 110 : 0);
  const transparent = !!opts.transparent;

  const edgeEls = edges
    .map((e) => {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (!s || !t) return '';
      const a = handlePoint(s, e.sourceHandle, true);
      const b = handlePoint(t, e.targetHandle, false);
      // step->action edges are horizontal; sequence edges vertical-first.
      const verticalFirst = !(e.sourceHandle === 'right' || e.sourceHandle === 'left');
      const bend = typeof (e as any).data?.bend === 'number' ? (e as any).data.bend : undefined;
      const d = edgePath(a, b, verticalFirst, bend);
      return `<path d="${d}" fill="none" stroke="${INK}" stroke-width="3" marker-end="url(#gm-arrow)" data-edge="${esc(e.id)}"/>`;
    })
    .join('');

  // boxes first (behind), then the rest in array order
  const ordered = [...nodes].sort((a, b) => (a.type === 'boxNode' ? -1 : b.type === 'boxNode' ? 1 : 0));
  const nodeEls = ordered.map((n) => drawNode(n, transparent)).join('');

  const bg = transparent
    ? ''
    : opts.dotGrid
      ? `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="url(#gm-dots)"/>`
      : `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff"/>`;

  let widthAttr = '';
  if (opts.widthPx) {
    const hPx = Math.round((opts.widthPx * vbH) / vbW);
    widthAttr = ` width="${opts.widthPx}" height="${hPx}"`;
  } else if (!opts.forThumbnail) {
    widthAttr = ` width="${Math.round(vbW)}" height="${Math.round(vbH)}"`;
  }

  const tb = opts.titleBlock?.enabled ? drawTitleBlock(opts.titleBlock, { x: vbX, y: vbY, w: vbW, h: vbH }) : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}"${widthAttr} font-family="${FONT}">
  <defs>
    <marker id="gm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="${INK}"/>
    </marker>
    <pattern id="gm-dots" width="20" height="20" patternUnits="userSpaceOnUse">
      <rect width="20" height="20" fill="#ffffff"/>
      <circle cx="1.5" cy="1.5" r="1.5" fill="#c9ced6"/>
    </pattern>
  </defs>
  ${bg}
  ${edgeEls}
  ${nodeEls}
  ${tb}
</svg>`;
}

export function svgBBox(file: GrafcetFile, padding = 40) {
  const bb = diagramBBox(file.nodes || []);
  return { x: bb.x - padding, y: bb.y - padding, w: bb.w + padding * 2, h: bb.h + padding * 2 };
}
