// GrafcetMaker domain model — IEC 60848 GRAFCET documents.
//
// On-disk format is compatible with grafcet.io's documented `.grafcetio`
// JSON (v1.0): { version, createdWith, createdAt, counter, nodes, edges }.
// GrafcetMaker-only data lives under `meta` so files stay exchangeable.

export interface GNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, any>;
  width?: number;
  height?: number;
}

export interface GEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  type?: string;
  label?: string;
  data?: any;
}

export interface TitleBlock {
  enabled: boolean;
  title: string;
  creator: string;
  date: string;
  project: string;
  company: string;
  filename: string;
}

export interface GrafcetFile {
  version: '1.0';
  createdWith: string;
  createdAt: string;
  counter: number;
  nodes: GNode[];
  edges: GEdge[];
  meta?: {
    title?: string;
    tags?: string[];
    pinned?: boolean;
    symbols?: SymbolEntry[];
    titleBlock?: TitleBlock;
    exportSettings?: ExportSettings;
  };
}

export interface ExportSettings {
  format: 'png' | 'svg' | 'pdf' | 'grafcetio';
  scale: number; // percent
  transparentBg: boolean;
  includeDotGrid: boolean;
  paperSize: 'a4' | 'a3' | 'a2';
  orientation: 'portrait' | 'landscape';
  multipage?: boolean;
  overlapMm?: number;
  titleBlock: TitleBlock;
}

export const defaultExportSettings = (): ExportSettings => ({
  format: 'pdf',
  scale: 100,
  transparentBg: false,
  includeDotGrid: false,
  paperSize: 'a4',
  orientation: 'portrait',
  multipage: false,
  overlapMm: 10,
  titleBlock: {
    enabled: false,
    title: '',
    creator: '',
    date: new Date().toISOString().slice(0, 10),
    project: '',
    company: '',
    filename: '',
  },
});

export interface VersionEntry {
  file: GrafcetFile;
  at: string; // ISO timestamp
}

export interface DiagramRecord {
  id: string; // relative path (file storage) or uid (local storage)
  title: string;
  file: GrafcetFile;
  updatedAt: string;
  tags: string[];
  folder?: string; // relative subfolder inside the library root ('' = root)
  path?: string; // absolute provider path (Electron) or relative path (folder)
  versions?: VersionEntry[];
  mtime?: number; // on-disk modification time (epoch ms) when loaded/last saved; used for save-conflict detection
}

export type SymbolKind = 'input' | 'output' | 'step' | 'transition' | 'action' | 'variable';

export interface SymbolEntry {
  name: string;
  description: string;
  address: string;
  kind: SymbolKind;
  dataType?: string;
}

// ---- type taxonomy --------------------------------------------------------

export const STEP_TYPES = ['step', 'initialStep', 'enclosingStep', 'macroStep'];
export const TRANSITION_TYPES = ['transition', 'startTransition', 'pitTransition'];
export const ACTION_TYPES = [
  'continuous',
  'set',
  'reset',
  'delayed',
  'limited',
  'pulse',
  'conditional',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const DIVERGENCE_TYPES = ['andSplit', 'andNode', 'orSplit', 'orNode', 'andJoin', 'orJoin'];
export const LOOP_TYPES = ['loopNode', 'startLoop', 'endLoop'];

export const isStepType = (t: string) => STEP_TYPES.includes(t);
export const isTransitionType = (t: string) => TRANSITION_TYPES.includes(t);
export const isActionType = (t: string) => t === 'action' || t === 'forcedCommand';
export const isDivergenceType = (t: string) => DIVERGENCE_TYPES.includes(t);
const isAnd = (t: string) => t.startsWith('and');
const isJoin = (t: string) => t.includes('Join');
export const divergenceKind = (t: string) => ({ and: isAnd(t), join: isJoin(t) });

// ---- ids / names ----------------------------------------------------------

let counter = 1000;
export function uid(prefix: string): string {
  counter += 1;
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}-${Date.now()}-${rand}${counter.toString(36)}`;
}

const NAME_A = ['kinetic', 'silent', 'amber', 'rapid', 'solar', 'velvet', 'brisk', 'lucid', 'nova', 'cobalt'];
const NAME_B = ['capacitor', 'piston', 'harbor', 'meadow', 'circuit', 'magnet', 'tundra', 'velour', 'orbit', 'basalt'];
export function autoName(): string {
  const a = NAME_A[Math.floor(Math.random() * NAME_A.length)];
  const b = NAME_B[Math.floor(Math.random() * NAME_B.length)];
  const hex = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  return `${a}-${b}-${hex}`;
}

export function slugify(title: string): string {
  const s = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'grafcet';
}

// ---- creation -------------------------------------------------------------

export function createEmptyDiagram(title?: string): GrafcetFile {
  const name = title || autoName();
  return {
    version: '1.0',
    createdWith: 'GrafcetMaker',
    createdAt: new Date().toISOString(),
    counter: 2,
    nodes: [
      {
        id: 'initial-step-0',
        type: 'initialStep',
        position: { x: 400, y: 100 },
        data: { label: '0' },
        width: 60,
        height: 60,
      },
      {
        id: 'transition-0',
        type: 'transition',
        position: { x: 400, y: 160 },
        data: { label: '1̲' },
        width: 84,
        height: 90,
      },
    ],
    edges: [
      {
        id: 'e-initial-step-0-transition-0',
        source: 'initial-step-0',
        sourceHandle: 'bottom',
        target: 'transition-0',
        targetHandle: 'top',
        type: 'defaultEdge',
      },
    ],
    meta: { title: name, tags: [], exportSettings: defaultExportSettings() },
  };
}

export function defaultNodeData(type: string): Record<string, any> {
  switch (type) {
    case 'step':
    case 'initialStep':
    case 'enclosingStep':
      return { label: '' };
    case 'macroStep':
      return { label: 'M1' };
    case 'transition':
    case 'startTransition':
    case 'pitTransition':
      return { label: '', comment: '' };
    case 'action':
      return { label: '', actionType: 'continuous', time: '', condition: '' };
    case 'forcedCommand':
      return { label: 'G1 {}', actionType: 'continuous', time: '', condition: '' };
    case 'andSplit':
    case 'andNode':
      return { label: '', width: 260 };
    case 'orSplit':
    case 'orNode':
      return { label: '', width: 260 };
    case 'andJoin':
    case 'orJoin':
      return { label: '', width: 260 };
    case 'loopNode':
      return { label: '*', marker: '*' };
    case 'startLoop':
    case 'endLoop':
      return { label: '', marker: '' };
    case 'boxNode':
      return { topLabel: '1', bottomLabel: '', label: '', width: 360, height: 240 };
    case 'text':
      return { label: '', fontSize: 16, bold: false };
    default:
      return { label: '' };
  }
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
export function measureTextWidth(text: string, fontPx = 16, bold = false): number {
  const clean = String(text || '');
  if (typeof document !== 'undefined') {
    if (measureCtx === undefined) {
      measureCtx = document.createElement('canvas').getContext('2d');
    }
    if (measureCtx) {
      measureCtx.font = `${bold ? '700 ' : ''}${fontPx}px "Segoe UI", Arial, sans-serif`;
      return measureCtx.measureText(clean).width;
    }
  }
  return clean.length * fontPx * 0.58;
}

/** Default rendered size of a node in canvas units (before auto-measure). */
export function nodeSize(node: GNode): { w: number; h: number } {
  const d = node.data || {};
  switch (node.type) {
    case 'step':
    case 'initialStep':
    case 'enclosingStep':
    case 'macroStep':
      return { w: d.size || node.width || 60, h: d.size || node.height || 60 };
    case 'transition':
    case 'startTransition':
    case 'pitTransition':
      return { w: d.length || node.width || 84, h: node.height || 90 };
    case 'action': {
      // 92 tall container: ~27px annotation zone above the 56px box (matches grafcet.io geometry).
      // Width: manual override > grafcet.io's measured width > live text measure.
      const auto = Math.max(189, measureTextWidth(String(d.label || '')) + 48);
      return { w: d.measuredWidth || d.lastMeasuredWidth || auto, h: 92 };
    }
    case 'forcedCommand':
      return { w: node.width || 200, h: 56 };
    case 'andSplit':
    case 'andNode':
    case 'orSplit':
    case 'orNode':
    case 'andJoin':
    case 'orJoin':
      return { w: d.width || node.width || 260, h: 16 };
    case 'loopNode':
      return { w: 24, h: 64 };
    case 'startLoop':
    case 'endLoop':
      return { w: 48, h: 48 };
    case 'boxNode':
      return { w: d.width || node.width || 360, h: d.height || node.height || 240 };
    case 'text': {
      const fs = Number(d.fontSize || 16);
      const text = String(d.label || 'Texto');
      const lines = text.split('\n');
      return {
        w: Math.max(...lines.map((l) => measureTextWidth(l, fs, !!d.bold))) + 8,
        h: lines.length * fs * 1.3 + 6,
      };
    }
    default:
      return { w: node.width || 120, h: node.height || 60 };
  }
}

export function diagramBBox(nodes: GNode[]): { x: number; y: number; w: number; h: number } {
  if (!nodes.length) return { x: 0, y: 0, w: 800, h: 600 };
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const n of nodes) {
    const { w, h } = nodeSize(n);
    // transition comment spills left, label spills right; measure actual text width
    // so exports never clip them (grafcet.io geometry: comment at x-10 end-anchored,
    // label at x+w+10 start-anchored).
    let padL = 0;
    let padR = 0;
    if (isTransitionType(n.type)) {
      const d = n.data || {};
      padL = d.comment ? measureTextWidth(String(d.comment), 15) + 10 : 0;
      padR = d.label ? measureTextWidth(String(d.label), 16) + 10 : 0;
    }
    minX = Math.min(minX, n.position.x - padL);
    maxX = Math.max(maxX, n.position.x + w + padR);
    minY = Math.min(minY, n.position.y);
    maxY = Math.max(maxY, n.position.y + h);
  }
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

// ---- (de)serialisation ----------------------------------------------------

/** Strip React-Flow runtime props; keep the portable `.grafcetio` subset. */
export function cleanFile(file: GrafcetFile): GrafcetFile {
  const nodes: GNode[] = (file.nodes || []).map((n) => {
    const out: GNode = {
      id: n.id,
      type: n.type,
      position: { x: Math.round(n.position?.x ?? 0), y: Math.round(n.position?.y ?? 0) },
      data: { ...(n.data || {}) },
    };
    const { w, h } = nodeSize(out);
    if (n.type !== 'text') {
      out.width = w;
      out.height = h;
    }
    return out;
  });
  const edges: GEdge[] = (file.edges || []).map((e) => ({
    id: e.id || uid('e'),
    source: e.source,
    target: e.target,
    ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
    ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
    type: e.type || 'defaultEdge',
    ...(e.label ? { label: e.label } : {}),
    ...(e.data?.bend !== undefined ? { data: { bend: e.data.bend } } : {}),
    ...(e.data?.waypoints ? { data: { ...(e.data?.bend !== undefined ? { bend: e.data.bend } : {}), waypoints: e.data.waypoints } } : {}),
  }));
  return {
    version: '1.0',
    createdWith: file.createdWith && file.createdWith !== 'grafcet.io' ? file.createdWith : 'GrafcetMaker',
    createdAt: file.createdAt || new Date().toISOString(),
    counter: file.counter || nodes.length + 1,
    nodes,
    edges,
    meta: file.meta,
  };
}

/** Tolerant import: accepts grafcet.io exports and GrafcetMaker files. */
export function sanitizeImport(raw: any): GrafcetFile {
  // No invented titles: files without meta.title/name keep title '' and the
  // caller derives the display title from the filename (deterministic).
  const nodesIn: any[] = Array.isArray(raw?.nodes) ? raw.nodes : [];
  const edgesIn: any[] = Array.isArray(raw?.edges) ? raw.edges : [];
  const nodes: GNode[] = nodesIn
    .filter((n) => n && n.id && n.type)
    .map((n) => ({
      id: String(n.id),
      type: String(n.type),
      position: { x: Number(n.position?.x ?? 0), y: Number(n.position?.y ?? 0) },
      data: { ...defaultNodeData(String(n.type)), ...(n.data || {}) },
      ...(n.width ? { width: Number(n.width) } : {}),
      ...(n.height ? { height: Number(n.height) } : {}),
    }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges: GEdge[] = edgesIn
    .filter((e) => e && ids.has(e.source) && ids.has(e.target))
    .map((e, i) => ({
      id: String(e.id || `e-${e.source}-${e.target}-${i}`),
      source: String(e.source),
      target: String(e.target),
      ...(e.sourceHandle ? { sourceHandle: String(e.sourceHandle) } : {}),
      ...(e.targetHandle ? { targetHandle: String(e.targetHandle) } : {}),
      type: String(e.type || 'defaultEdge'),
      ...(e.label ? { label: String(e.label) } : {}),
      ...(e.data?.waypoints ? { data: { waypoints: e.data.waypoints } } : {}),
    }));
  const title = sanitizeTitle(raw?.meta?.title || raw?.name);
  return {
    version: '1.0',
    createdWith: 'GrafcetMaker',
    createdAt: raw?.createdAt || new Date().toISOString(),
    counter: Number(raw?.counter || nodes.length + 1),
    nodes,
    edges,
    meta: {
      title,
      tags: Array.isArray(raw?.meta?.tags) ? raw.meta.tags.map(String) : [],
      symbols: sanitizeSymbols(raw?.meta?.symbols),
      pinned: raw?.meta?.pinned === true ? true : undefined,
      titleBlock: raw?.meta?.titleBlock,
      exportSettings: raw?.meta?.exportSettings ?? raw?.exportSettings,
    },
  };
}

const SYMBOL_KINDS: SymbolKind[] = ['input', 'output', 'step', 'transition', 'action', 'variable'];

function sanitizeSymbols(v: any): SymbolEntry[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: SymbolEntry[] = [];
  for (const s of v) {
    if (!s || typeof s.name !== 'string' || !s.name.trim()) continue;
    out.push({
      name: s.name,
      description: typeof s.description === 'string' ? s.description : '',
      address: typeof s.address === 'string' ? s.address : '',
      kind: (SYMBOL_KINDS as string[]).includes(s.kind) ? s.kind : 'variable',
      ...(typeof s.dataType === 'string' && s.dataType ? { dataType: s.dataType } : {}),
    });
  }
  return out;
}

function sanitizeTitle(v: any): string {
  return typeof v === 'string' ? v.trim().slice(0, 120) : '';
}
