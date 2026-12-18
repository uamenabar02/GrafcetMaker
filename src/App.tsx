import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Connection,
  Edge,
  EdgeChange,
  MiniMap,
  NodeChange,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import {
  DiagramRecord,
  ExportSettings,
  GrafcetFile,
  cleanFile,
  createEmptyDiagram,
  defaultExportSettings,
  defaultNodeData,
  isActionType,
  isStepType,
  isTransitionType,
  nodeSize,
  sanitizeImport,
  slugify,
  uid,
} from './domain/model';
import { Lang, t as trFn } from './domain/i18n';
import { issueText, layoutDiagram, validateDiagram, type Issue } from './domain/validate';
import { symbolsToPlcCsv, type PlcFormat, type PlcVendor } from './domain/csvExport';
import { buildSiemensXlsx } from './domain/xlsx';
import { buildBrandXml, buildSiemensSdf, buildSiemensXml } from './domain/siemens';
import { insertionChain, insertionOptions } from './domain/insert';
import { edgeTypes, nodeTypes, defaultEdgeOptions } from './editor/nodes';
import NodeEditor from './editor/NodeEditor';
import EdgeEditor from './editor/EdgeEditor';
import ExportDialog from './editor/ExportDialog';
import LibraryDialog from './editor/LibraryDialog';
import {
  ElectronRepository,
  FolderRepository,
  LocalRepository,
  Repository,
  SaveConflictError,
  makeRecord,
  storage,
  type TrashEntry,
} from './storage/repository';
import { storeZip } from './domain/zip';
import HistoryDialog from './editor/HistoryDialog';
import SaveAsDialog from './editor/SaveAsDialog';
import BatchExportDialog from './editor/BatchExportDialog';
import FindReplaceDialog from './editor/FindReplaceDialog';
import { baseName, downloadBlob, exportExt, exportToBlob } from './export/exporters';
import { SymbolsDialog, SymbolsPicker, type PickerField } from './editor/Symbols';
import type { SymbolEntry, VersionEntry } from './domain/model';
import SimulationPanel from './simulation/SimulationPanel';
import { compileDiagram, createInitialState, tick, type CompiledDiagram } from './simulation/engine';
import { collectInputs } from './simulation/conditions';
import { actionRowValue, activeActionOutputs, effectiveSimInputs } from './simulation/actions';
import { TICK_SECONDS, simTickIntervalMs, type SimInputMeta, type SimInputs, type SimState } from './simulation/state';

type AnyNode = any;
type AnyEdge = Edge;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const toPosixPath = (p: string) => p.replace(/\\/g, '/');

// Inputs the diagram references — condition identifiers + structured Action
// row symbols — with numeric vs boolean live-control metadata.
function collectSimInputMeta(compiled: CompiledDiagram): SimInputMeta[] {
  const meta = new Map<string, boolean>();
  for (const t of compiled.transitions) collectInputs(t.cond, meta);
  for (const a of compiled.actions) {
    collectInputs(a.cond, meta);
    const rows = Array.isArray(a.node?.data?.actions) ? a.node.data.actions : [];
    for (const row of rows) {
      const name = String(row?.symbol ?? '').trim().toUpperCase();
      if (!name) continue;
      const value = actionRowValue(row?.state);
      const numeric = value !== undefined && value !== 0 && value !== 1;
      if (!meta.has(name) || (numeric && !meta.get(name))) meta.set(name, numeric);
    }
  }
  return [...meta.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([name, numeric]) => ({ name, numeric }));
}

function rfFromFile(file: GrafcetFile): { nodes: AnyNode[]; edges: AnyEdge[] } {
  const nodes = (file.nodes || []).map((n) => {
    const { w, h } = nodeSize(n);
    const data: Record<string, any> = { ...n.data };
    if (n.type.includes('Split') || n.type.includes('Join') || n.type === 'andNode' || n.type === 'orNode') {
      // Preserve exact attachment offsets used by edges (handle-<off/10>).
      const used = new Set<number>([0, w]);
      for (const e of file.edges || []) {
        const pairs: Array<[string, string | undefined]> = [
          [e.source, e.sourceHandle],
          [e.target, e.targetHandle],
        ];
        for (const [nid, hd] of pairs) {
          if (nid !== n.id || !hd) continue;
          const m = /^(?:source|handle)-(\d+)$/.exec(hd);
          if (m) used.add(Number(m[1]) * 10); // grafcet.io allows handles beyond the bar end
        }
      }
      for (let off = 0; off <= w; off += 100) used.add(off);
      data.handleOffsets = [...used].sort((a, b) => a - b);
    }
    return {
      id: n.id,
      type: n.type,
      position: { ...n.position },
      data,
      width: n.type === 'text' ? undefined : w,
      height: n.type === 'text' ? undefined : h,
      zIndex: n.type === 'boxNode' ? 0 : 10,
    } as AnyNode;
  });
  const edges = (file.edges || []).map(
    (e) =>
      ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        type: 'grafcet',
        label: e.label,
        ...(e.data ? { data: { ...e.data } } : {}),
      }) as AnyEdge,
  );
  return { nodes, edges };
}

function fileFromRF(
  nodes: AnyNode[],
  edges: AnyEdge[],
  prev: GrafcetFile,
  title: string,
  tags: string[],
  exportSettings: ExportSettings,
  symbols?: SymbolEntry[],
): GrafcetFile {
  const file: GrafcetFile = {
    ...prev,
    nodes: nodes.filter((n) => n.id !== '__ghost__').map((n) => {
      // handleOffsets: React-Flow runtime only; __sim*: simulation runtime only — never saved.
      const { handleOffsets: _ho, __simActive: _sa, __simConflict: _sc, ...data } = n.data || {};
      return {
      id: n.id,
      type: n.type,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      data: { ...data },
      ...(n.width ? { width: Math.round(n.width) } : {}),
      ...(n.height ? { height: Math.round(n.height) } : {}),
      };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle || undefined,
      targetHandle: e.targetHandle || undefined,
      type: 'defaultEdge',
      ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}),
      ...(e.data?.bend !== undefined ? { data: { bend: e.data.bend } } : {}),
    })),
    meta: { ...(prev.meta || {}), title, tags, exportSettings, symbols: symbols ?? prev.meta?.symbols },
  };
  return cleanFile(file);
}

const PALETTE: Array<{ type: string; icon: string; labelKey: keyof typeof import('./domain/i18n').dict.es }> = [
  { type: 'step', icon: '▢', labelKey: 'step' },
  { type: 'transition', icon: '＋', labelKey: 'transition' },
  { type: 'action', icon: '▭', labelKey: 'action' },
  { type: 'text', icon: 'T', labelKey: 'comment' },
  { type: 'loopNode', icon: '↑', labelKey: 'feedback' },
  { type: 'endLoop', icon: '↓', labelKey: 'jump' },
  { type: 'andSplit', icon: 'Y', labelKey: 'andDiv' },
  { type: 'orSplit', icon: 'O', labelKey: 'orDiv' },
  { type: 'forcedCommand', icon: '▣', labelKey: 'forced' },
  { type: 'boxNode', icon: '⌗', labelKey: 'enclosure' },
  { type: 'macroStep', icon: '☰', labelKey: 'sequence' },
];
const ALT_SPAWN = ['step', 'transition', 'action', 'text', 'loopNode', 'endLoop', 'andSplit', 'forcedCommand', 'boxNode'];
const PREFIX: Record<string, string> = {
  step: 'step',
  initialStep: 'initial-step',
  enclosingStep: 'enclosing-step',
  macroStep: 'macro-step',
  transition: 'transition',
  startTransition: 'start-transition',
  pitTransition: 'pit-transition',
  action: 'action',
  forcedCommand: 'forced',
  andSplit: 'andSplit',
  andNode: 'andNode',
  orSplit: 'orSplit',
  orNode: 'orNode',
  andJoin: 'andJoin',
  orJoin: 'orJoin',
  loopNode: 'loopNode',
  startLoop: 'startLoop',
  endLoop: 'endLoop',
  boxNode: 'boxNode',
  text: 'text',
};

function Shell() {
  const rf = useReactFlow();
  const wrapRef = useRef<HTMLDivElement>(null);
  const mouseRef = useRef({ x: 0, y: 0 });
  const repoRef = useRef<Repository>(new LocalRepository());
  const clipboardRef = useRef<{ nodes: AnyNode[]; edges: AnyEdge[] } | null>(null);
  const nodesRef = useRef<AnyNode[]>([]);
  const edgesRef = useRef<AnyEdge[]>([]);
  const pastRef = useRef<Array<{ nodes: AnyNode[]; edges: AnyEdge[] }>>([]);
  const futureRef = useRef<Array<{ nodes: AnyNode[]; edges: AnyEdge[] }>>([]);
  const readyRef = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const spawnTick = useRef(0);

  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('gm.lang') as Lang) || 'es');
  const [themePref, setThemePref] = useState<string>(() => localStorage.getItem('gm.theme') || 'system');
  const [nodes, setNodesState] = useState<AnyNode[]>([]);
  const [edges, setEdgesState] = useState<AnyEdge[]>([]);
  const [records, setRecords] = useState<DiagramRecord[]>([]);
  const [currentId, setCurrentId] = useState('');
  const [title, setTitle] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [tagsText, setTagsText] = useState('');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'unsaved' | 'saving'>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const conflictRef = useRef(false);
  const [repoKind, setRepoKind] = useState<'electron' | 'folder' | 'local'>('local');
  const [storageLabel, setStorageLabel] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [exportOpen, setExportOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [showMinimap, setShowMinimap] = useState(() => localStorage.getItem('gm.minimap') !== '0');
  const [locked, setLocked] = useState(() => localStorage.getItem('gm.locked') === '1');
  const lockedRef = useRef(locked);
  const [zoomPct, setZoomPct] = useState(100);
  const [batchOpen, setBatchOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [selRect, setSelRect] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const areaSelectAtRef = useRef(0);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [symbols, setSymbols] = useState<SymbolEntry[]>([]);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [symbolsDockOpen, setSymbolsDockOpen] = useState(false);
  const [symbolsDockW, setSymbolsDockW] = useState(320);
  const dockDragW = useRef(0);
  const [pickerNodeId, setPickerNodeId] = useState<string | null>(null);
  const [connSignal, setConnSignal] = useState(0);
  const [historyState, setHistoryState] = useState<{ rec: DiagramRecord; entries: VersionEntry[] } | null>(null);
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [currentFolder, setCurrentFolder] = useState('');
  const [currentPath, setCurrentPath] = useState<string | undefined>(undefined);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [confirmNew, setConfirmNew] = useState(false);
  const [confirmCloseOthers, setConfirmCloseOthers] = useState(false);
  const [windowCount, setWindowCount] = useState(1);
  const [currentMtime, setCurrentMtime] = useState<number | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);
  const [insertChooser, setInsertChooser] = useState<{ edgeId: string; x: number; y: number } | null>(null);
  const [presetChooser, setPresetChooser] = useState<{ nodeId: string; preset: string; edgeId: string; x: number; y: number } | null>(null);
  // ---- simulation (Phase 2) --------------------------------------------------
  const [simMode, setSimMode] = useState(false);
  const [simCompiled, setSimCompiled] = useState<CompiledDiagram | null>(null);
  const [simState, setSimState] = useState<SimState | null>(null);
  const [simInputs, setSimInputs] = useState<SimInputs>({});
  const [simOverrides, setSimOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const [simInputMeta, setSimInputMeta] = useState<SimInputMeta[]>([]);
  const [simRunning, setSimRunning] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const simLockPrev = useRef(false);
  const simStateRef = useRef<SimState | null>(null);
  const simInputsRef = useRef<SimInputs>({});
  const simOverridesRef = useRef<Set<string>>(new Set());
  const simExitRef = useRef<() => void>(() => {});
  const [editorClosedId, setEditorClosedId] = useState<string | null>(null);
  const [mouseFlow, setMouseFlow] = useState<{ x: number; y: number } | null>(null);
  const mouseRafRef = useRef(0);
  const [exportSettings, setExportSettings] = useState<ExportSettings>(defaultExportSettings());
  const [historyTick, setHistoryTick] = useState(0);

  const tr = useCallback((k: keyof typeof import('./domain/i18n').dict.es) => trFn(lang, k), [lang]);

  const setNodes = useCallback((n: AnyNode[]) => {
    nodesRef.current = n;
    setNodesState(n);
  }, []);
  const setEdges = useCallback((e: AnyEdge[]) => {
    edgesRef.current = e;
    setEdgesState(e);
  }, []);

  const tags = useMemo(
    () =>
      tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [tagsText],
  );

  const currentFile = useMemo(
    () =>
      fileFromRF(
        nodes,
        edges,
        records.find((r) => r.id === currentId)?.file || createEmptyDiagram(title || 'grafcet'),
        title,
        tags,
        exportSettings,
        symbols,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentId, nodes, edges, records, symbols, tagsText, title, exportSettings],
  );

  const issues = useMemo(() => validateDiagram(currentFile), [currentFile]);

  // "+" insert buttons are per-connection: shown only while the pointer is
  // near that wire (proximity by flow coordinates, so zero-gap wires under
  // the boxes still trigger at their boundary). Hovering an element shows
  // nothing — presets there require a click (selection).
  const edgesForRender = useMemo(() => {
    if (!mouseFlow) return edges;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const handlePoint = (n: AnyNode, handle?: string | null) => {
      const s = nodeSize(n as any);
      const spineX = isTransitionType(n.type) ? n.position.x + 30 : n.position.x + s.w / 2;
      if (handle === 'top') return { x: spineX, y: n.position.y };
      if (handle === 'left') return { x: n.position.x, y: n.position.y + s.h / 2 };
      if (handle === 'right') return { x: n.position.x + s.w, y: n.position.y + s.h / 2 };
      if (handle?.startsWith('source-')) return { x: n.position.x + parseFloat(handle.slice(7)) * 10, y: n.position.y + s.h };
      if (handle?.startsWith('handle-')) return { x: n.position.x + parseFloat(handle.slice(7)) * 10, y: n.position.y };
      return { x: spineX, y: n.position.y + s.h };
    };
    const segDist = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    };
    return edges.map((e) => {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (!s || !t) return e;
      const near = segDist(mouseFlow, handlePoint(s, e.sourceHandle), handlePoint(t, e.targetHandle)) < 14;
      return near ? { ...e, data: { ...(e.data || {}), showInsert: true } } : e;
    });
  }, [edges, mouseFlow, nodes]);
  const errIssues = useMemo(() => issues.filter((i) => i.level !== 'warning'), [issues]);
  const warnIssues = useMemo(() => issues.filter((i) => i.level === 'warning'), [issues]);

  // ---- history -------------------------------------------------------------
  const snapshot = useCallback(
    () => ({
      // '__ghost__' is the transient palette-drag preview; never let it into undo history.
      nodes: clone(nodesRef.current.filter((n) => n.id !== '__ghost__')),
      edges: clone(edgesRef.current),
    }),
    [],
  );
  const sameState = (a: { nodes: unknown; edges: unknown }, b: { nodes: unknown; edges: unknown }) =>
    JSON.stringify(a) === JSON.stringify(b);
  const pushHistory = useCallback(() => {
    const snap = snapshot();
    const top = pastRef.current[pastRef.current.length - 1];
    if (top && sameState(top, snap)) return; // redundant entry (e.g. commit without changes)
    pastRef.current = [...pastRef.current.slice(-199), snap];
    futureRef.current = [];
    setHistoryTick((v) => v + 1);
  }, [snapshot]);
  const undo = useCallback(() => {
    const cur = snapshot();
    const past = [...pastRef.current];
    let prev = past.pop();
    // Skip snapshots identical to the current state so one Ctrl+Z always
    // produces a visible change (no silent no-op undo steps).
    while (prev && sameState(prev, cur)) prev = past.pop();
    if (!prev) {
      pastRef.current = past;
      return;
    }
    futureRef.current = [cur, ...futureRef.current];
    pastRef.current = past;
    setNodes(clone(prev.nodes));
    setEdges(clone(prev.edges));
    setHistoryTick((v) => v + 1);
  }, [setEdges, setNodes, snapshot]);
  const redo = useCallback(() => {
    const cur = snapshot();
    const fut = [...futureRef.current];
    let next = fut.shift();
    while (next && sameState(next, cur)) next = fut.shift();
    if (!next) {
      futureRef.current = fut;
      return;
    }
    pastRef.current = [...pastRef.current, cur];
    futureRef.current = fut;
    setNodes(clone(next.nodes));
    setEdges(clone(next.edges));
    setHistoryTick((v) => v + 1);
  }, [setEdges, setNodes, snapshot]);

  // ---- persistence ----------------------------------------------------------
  const upsertRecord = useCallback((rec: DiagramRecord) => {
    setRecords((rs) => {
      const rest = rs.filter((r) => r.id !== rec.id && slugify(r.title) !== slugify(rec.title));
      return [rec, ...rest].sort((a, b) => {
        const pa = a.file.meta?.pinned ? 0 : 1;
        const pb = b.file.meta?.pinned ? 0 : 1;
        return pa - pb || b.updatedAt.localeCompare(a.updatedAt);
      });
    });
  }, []);

  const folders = useMemo(
    () => [...new Set(records.map((r) => r.folder || ''))].sort(),
    [records],
  );

  const showSaveToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setSaveToast({ kind, text });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setSaveToast(null), 4000);
  }, []);

  const saveNow = useCallback(
    async (manual = false, opts?: { force?: boolean }) => {
      if (!readyRef.current) return;
      if (conflictRef.current && !opts?.force) return; // conflict banner is showing; autosave paused
      setSaveStatus('saving');
      const prevRec = records.find((r) => r.id === currentId);
      const prevFile = prevRec?.file || createEmptyDiagram(title);
      const file = fileFromRF(nodesRef.current, edgesRef.current, prevFile, title, tags, exportSettings, symbols);
      const rec: DiagramRecord = {
        id: currentId || slugify(title),
        title,
        file,
        updatedAt: new Date().toISOString(),
        tags,
        folder: currentFolder,
        path: currentPath,
        mtime: currentMtime ?? prevRec?.mtime,
      };
      if (manual) {
        const prev = records.find((r) => r.id === currentId);
        if (prev) {
          try {
            await repoRef.current.addHistory(prev, prev.file);
          } catch {}
        }
      }
      try {
        const saved = await repoRef.current.save(rec, opts);
        setCurrentId(saved.id);
        setCurrentMtime(saved.mtime ?? null);
        storage.setCurrentId(saved.id);
        upsertRecord(saved);
        setSaveStatus('saved');
        setLastSavedAt(saved.updatedAt || new Date().toISOString());
        if (manual) {
          const when = new Date(saved.updatedAt || Date.now()).toLocaleString(
            lang === 'es' ? 'es-ES' : 'en-GB',
            { dateStyle: 'short', timeStyle: 'medium' },
          );
          showSaveToast('ok', `${tr('saveOk')} — ${when}`);
        }
      } catch (e) {
        console.error(e);
        setSaveStatus('unsaved');
        if (e instanceof SaveConflictError || (e as any)?.code === 'GM_CONFLICT') {
          conflictRef.current = true;
          setSaveConflict(true);
          if (manual) showSaveToast('err', tr('fileConflict'));
          return;
        }
        if (manual) showSaveToast('err', tr('saveFailed'));
      }
    },
    [currentId, currentFolder, currentMtime, currentPath, exportSettings, lang, records, showSaveToast, symbols, tags, title, tr, upsertRecord],
  );

  const openRecord = useCallback(
    (rec: DiagramRecord) => {
      readyRef.current = false;
      simExitRef.current(); // a diagram switch always leaves simulation mode
      const { nodes: n, edges: e } = rfFromFile(rec.file);
      setNodes(n);
      setEdges(e);
      setCurrentId(rec.id);
      setOpenTabIds((prev) => (prev.includes(rec.id) ? prev : [...prev.slice(-7), rec.id]));
      setCurrentFolder(rec.folder || '');
      setCurrentPath(rec.path);
      setCurrentMtime(rec.mtime ?? null);
      setSymbols(rec.file.meta?.symbols || []);
      setLastSavedAt(rec.updatedAt || null);
      setTitle(rec.title);
      setTagsText((rec.tags || []).join(', '));
      setExportSettings(rec.file.meta?.exportSettings || defaultExportSettings());
      pastRef.current = [];
      futureRef.current = [];
      setSelectedIds([]);
      storage.setCurrentId(rec.id);
      setSaveConflict(false);
      conflictRef.current = false;
      setSaveStatus('saved');
      requestAnimationFrame(() => {
        rf.fitView({ padding: 0.25, duration: 350 });
        readyRef.current = true;
      });
    },
    [rf, setEdges, setNodes],
  );

  // File changed on disk (another window / external edit): keep my edits in
  // history, then reload the disk version.
  const reloadFromDisk = useCallback(async () => {
    const cur = records.find((r) => r.id === currentId);
    if (cur) {
      try {
        await repoRef.current.addHistory(cur, currentFile);
      } catch {}
    }
    const fresh = await repoRef.current.list().catch(() => [] as DiagramRecord[]);
    setRecords(fresh);
    const target =
      (cur?.path && fresh.find((r) => r.path === cur.path)) || fresh.find((r) => r.id === currentId);
    setSaveConflict(false);
    conflictRef.current = false;
    if (target) openRecord(target);
  }, [currentFile, currentId, openRecord, records]);

  const keepMineChanges = useCallback(async () => {
    setSaveConflict(false);
    conflictRef.current = false;
    await saveNow(true, { force: true });
  }, [saveNow]);

  const initStartedRef = useRef(false);
  useEffect(() => {
    if (initStartedRef.current) return; // StrictMode double-invoke guard (dev)
    initStartedRef.current = true;
    let cancelled = false;
    (async () => {
      let repo: Repository = new LocalRepository();
      let kind: Repository['kind'] = 'local';
      let label = trFn(lang, 'localStorage');
      if (window.grafcetDesktop) {
        let dir = storage.getElectronDir();
        if (!dir) {
          try {
            const chosen = await window.grafcetDesktop.chooseDirectory();
            if (chosen) {
              dir = chosen;
              storage.setElectronDir(chosen);
            }
          } catch {}
        }
        if (dir) {
          repo = new ElectronRepository(dir);
          kind = 'electron';
          label = (repo as ElectronRepository).folderName || dir;
        }
      }
      repoRef.current = repo;
      if (!cancelled) {
        setRepoKind(kind);
        setStorageLabel(label);
      }
      try {
        const list = await repo.list();
        if (cancelled) return;
        setRecords(list);
        try {
          const savedTabs: string[] = JSON.parse(localStorage.getItem('grafcetmaker.openTabs') || '[]');
          const valid = savedTabs.filter((id) => list.some((r) => r.id === id));
          if (valid.length) setOpenTabIds(valid.slice(-8));
        } catch {}
        const urlRecordId = new URLSearchParams(location.search).get('recordId');
        const cur =
          (urlRecordId ? list.find((r) => r.id === urlRecordId) : undefined) ||
          list.find((r) => r.id === storage.getCurrentId()) ||
          list[0];
        if (cur) openRecord(cur);
        else {
          const rec = makeRecord();
          openRecord(rec);
          try {
            const saved = await repo.save(rec);
            if (!cancelled) {
              setCurrentId(saved.id);
              setCurrentMtime(saved.mtime ?? null);
              storage.setCurrentId(saved.id);
              setRecords([saved]);
              setSaveStatus('saved');
              setLastSavedAt(saved.updatedAt || null);
            }
          } catch {}
        }
        readyRef.current = true;
      } catch (e) {
        console.error(e);
        if (!cancelled) readyRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // autosave (debounced)
  useEffect(() => {
    if (!readyRef.current) return;
    if (conflictRef.current) return; // paused while the conflict banner is up
    if (simMode) return; // simulation mutates node data (__sim*); never autosave mid-sim
    setSaveStatus((s) => (s === 'saving' ? s : 'unsaved'));
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void saveNow(false);
    }, 800);
    return () => window.clearTimeout(saveTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, title, tagsText, simMode]);

  useEffect(() => {
    localStorage.setItem('gm.lang', lang);
  }, [lang]);
  // Title is a draft while typing: only committed (Enter/blur) titles reach
  // state/autosave, so intermediate keystrokes never create/rename files.
  useEffect(() => {
    if (document.activeElement !== titleInputRef.current) setTitleDraft(title);
  }, [title]);
  const commitTitle = () => {
    const t = titleDraft.trim();
    if (t && t !== title) setTitle(t);
    else setTitleDraft(title);
  };
  useEffect(() => {
    localStorage.setItem('gm.minimap', showMinimap ? '1' : '0');
  }, [showMinimap]);
  useEffect(() => {
    localStorage.setItem('gm.locked', locked ? '1' : '0');
    lockedRef.current = locked;
    (window as any).__gmLocked = locked;
  }, [locked]);
  useEffect(() => {
    try {
      localStorage.setItem('grafcetmaker.openTabs', JSON.stringify(openTabIds));
    } catch {}
  }, [openTabIds]);
  useEffect(() => {
    localStorage.setItem('gm.theme', themePref);
  }, [themePref]);

  const resolvedDark = themePref === 'dark' || (themePref === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);

  // ---- node creation ---------------------------------------------------------
  const nextStepLabel = useCallback(() => {
    let max = 0;
    for (const n of nodesRef.current) {
      if (isStepType(n.type)) {
        const v = parseInt(String(n.data?.label ?? ''), 10);
        if (!Number.isNaN(v)) max = Math.max(max, v);
      }
    }
    return String(max + 10);
  }, []);

  const makeRFNode = useCallback(
    (type: string, pos: { x: number; y: number }): AnyNode => {
      const data = defaultNodeData(type);
      if (type === 'step') data.label = nextStepLabel();
      const { w, h } = nodeSize({ id: '', type, position: pos, data } as any);
      return {
        id: uid(PREFIX[type] || 'node'),
        type,
        position: { x: Math.round(pos.x), y: Math.round(pos.y) },
        data,
        width: type === 'text' ? undefined : w,
        height: type === 'text' ? undefined : h,
        zIndex: type === 'boxNode' ? 0 : 10,
        selected: true,
      };
    },
    [nextStepLabel],
  );

  const centerPos = useCallback(() => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: 420, y: 220 };
    return rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 - 60 });
  }, [rf]);

  const addNode = useCallback(
    (type: string, atMouse = false) => {
      if (lockedRef.current) return;
      pushHistory();
      spawnTick.current += 1;
      const base = atMouse
        ? rf.screenToFlowPosition({ ...mouseRef.current })
        : centerPos();
      const pos = atMouse
        ? base
        : { x: base.x + (spawnTick.current % 5) * 36 - 72, y: base.y + (spawnTick.current % 4) * 36 - 54 };
      const node = makeRFNode(type, pos);
      setNodes([...nodesRef.current.map((n) => ({ ...n, selected: false })), node]);
      setSelectedIds([node.id]);
      setTimeout(() => {
        const el = document.querySelector<HTMLInputElement>('.node-editor .ne-input');
        el?.focus();
        el?.select();
      }, 60);
    },
    [centerPos, makeRFNode, pushHistory, rf, setNodes],
  );

  const suppressClickRef = useRef(0);
  const startPaletteDrag = (e: React.PointerEvent, type: string) => {
    if (lockedRef.current || e.button !== 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let ghostId: string | null = null;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      moved = true;
      const pos = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      if (!ghostId) {
        const g = makeRFNode(type, pos);
        g.id = '__ghost__';
        g.selected = false;
        (g as any).draggable = false;
        (g as any).selectable = false;
        (g as any).style = { opacity: 0.55, pointerEvents: 'none' };
        ghostId = g.id;
        setNodes([...nodesRef.current.map((n) => ({ ...n, selected: false })), g]);
      } else {
        setNodes(
          nodesRef.current.map((n) =>
            n.id === '__ghost__' ? { ...n, position: { x: Math.round(pos.x), y: Math.round(pos.y) } } : n,
          ),
        );
      }
    };
    const cancel = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      if (ghostId) setNodes(nodesRef.current.filter((n) => n.id !== '__ghost__'));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      if (!ghostId) return; // plain click falls through to onClick
      suppressClickRef.current = Date.now();
      const wrapRect = wrapRef.current?.getBoundingClientRect();
      const inside =
        !!wrapRect &&
        ev.clientX >= wrapRect.left && ev.clientX <= wrapRect.right &&
        ev.clientY >= wrapRect.top && ev.clientY <= wrapRect.bottom;
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const overUi = el?.closest('.palette') || el?.closest('.canvas-tools') || el?.closest('.node-editor');
      const ghost = nodesRef.current.find((n) => n.id === '__ghost__');
      if (inside && !overUi && ghost) {
        pushHistory();
        const real = makeRFNode(type, ghost.position);
        setNodes([
          ...nodesRef.current.filter((n) => n.id !== '__ghost__').map((n) => ({ ...n, selected: false })),
          { ...real, selected: true },
        ]);
        setSelectedIds([real.id]);
      } else {
        setNodes(nodesRef.current.filter((n) => n.id !== '__ghost__'));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };

  // Preset continuations (grafcet.io hover ghosts): create the default next
  // element for a direction, already connected. `preset` comes from the
  // node's PresetBar ('gm-create-preset' events dispatched in nodes.tsx).
  const createContinuation = useCallback(
    (id: string, preset: string, opts?: { branch?: 'new' }) => {
      if (lockedRef.current) return;
      const src = nodesRef.current.find((n) => n.id === id);
      if (!src) return;
      const { w, h } = nodeSize(src as any);
      const isSplit = src.type === 'andSplit' || src.type === 'orSplit';
      const isJoin =
        src.type === 'andJoin' || src.type === 'orJoin' || src.type === 'andNode' || src.type === 'orNode';
      // Owning step of an action chain (walk incoming edges backwards).
      const findOwnerStep = (fromId: string): AnyNode | undefined => {
        let cur: AnyNode | undefined = nodesRef.current.find((n) => n.id === fromId);
        const guard = new Set<string>();
        while (cur && !guard.has(cur.id)) {
          guard.add(cur.id);
          const inc = edgesRef.current.find((e) => e.target === cur!.id);
          const s = inc ? nodesRef.current.find((n) => n.id === inc.source) : undefined;
          if (!s) return undefined;
          if (isStepType(s.type)) return s;
          cur = s;
        }
        return undefined;
      };
      const parallelActionY = (step: AnyNode, fallback: number) => {
        let maxBottom = -Infinity;
        for (const e of edgesRef.current) {
          if (e.source !== step.id) continue;
          const t = nodesRef.current.find((n) => n.id === e.target);
          if (t && isActionType(t.type)) maxBottom = Math.max(maxBottom, t.position.y + nodeSize(t as any).h);
        }
        return maxBottom === -Infinity ? fallback : maxBottom + 40;
      };
      // Divergence handles live on a 50px offset grid; snap to the nearest real one.
      const gridOffset = (width: number) => {
        let best = 0;
        for (let o = 0; o <= width; o += 50) if (Math.abs(o - width / 2) < Math.abs(best - width / 2)) best = o;
        if (Math.abs(width - width / 2) < Math.abs(best - width / 2)) best = width;
        return best;
      };
      let type = 'step';
      let pos = { x: src.position.x, y: src.position.y + h + 40 };
      let sourceHandle = 'bottom';
      let targetHandle: string | undefined = 'top';
      let sourceId = src.id;
      // When inserting a divergence into an existing bottom connection,
      // we reroute source->oldTarget through source->split->oldTarget.
      let oldEdgeId: string | null = null;
      let oldEdgeTarget: string | null = null;
      let oldEdgeTargetHandle: string | undefined = undefined;
      switch (preset) {
        case 'transition':
          type = 'transition';
          if (isJoin) {
            pos = { x: src.position.x + (w / 2 - 30), y: src.position.y + h + 40 };
            sourceHandle = `source-${gridOffset(w) / 10}`; // join bottom handles are source-<offset/10>
          }
          if (opts?.branch === 'new') pos = { ...pos, x: pos.x + 140 };
          break;
        case 'and':
        case 'or':
          type = preset === 'and' ? 'andSplit' : 'orSplit';
          pos = { x: src.position.x + 30 - w / 2, y: src.position.y + h + 40 };
          // If there's an existing bottom connection, insert the divergence
          // into it (like the wire '+' button) instead of creating a new branch.
          const existingBottom = edgesRef.current.find(
            (e) => e.source === src.id && e.sourceHandle === 'bottom'
          );
          if (existingBottom) {
            oldEdgeId = existingBottom.id;
            oldEdgeTarget = existingBottom.target;
            oldEdgeTargetHandle = existingBottom.targetHandle ?? undefined;
          }
          if (opts?.branch === 'new') pos = { ...pos, x: pos.x + 140 };
          break;
        case 'loop':
          type = 'loopNode';
          pos = { x: src.position.x + (isStepType(src.type) ? w / 2 - 12 : 18), y: src.position.y + h + 40 };
          if (opts?.branch === 'new') pos = { ...pos, x: pos.x + 140 };
          break;
        case 'action-right': {
          type = 'action';
          sourceHandle = 'right';
          targetHandle = 'left';
          if (opts?.branch === 'new' && isActionType(src.type)) {
            // New parallel action under the owner's existing action stack.
            const owner = findOwnerStep(src.id);
            if (owner) {
              const ow = nodeSize(owner as any);
              sourceId = owner.id;
              pos = {
                x: owner.position.x + ow.w + 30,
                y: parallelActionY(owner, src.position.y + (h - 120) / 2),
              };
              break;
            }
          }
          if (opts?.branch === 'new' && isStepType(src.type)) {
            pos = {
              x: src.position.x + w + 30,
              y: parallelActionY(src, src.position.y + (h - 120) / 2),
            };
            break;
          }
          pos = { x: src.position.x + w + 30, y: src.position.y + (h - 120) / 2 };
          break;
        }
        case 'action-below': {
          type = 'action';
          // Parallel action of the same step: attach to the owning step
          // (grafcet.io attaches it to the step, not chained).
          const owner = findOwnerStep(src.id);
          if (owner) {
            sourceId = owner.id;
            sourceHandle = 'right';
            targetHandle = 'left';
            pos = { x: src.position.x, y: src.position.y + h + 40 };
          } else {
            pos = { x: src.position.x + w + 30, y: src.position.y + (h - 120) / 2 };
            sourceHandle = 'right';
            targetHandle = 'left';
          }
          break;
        }
        case 'step':
        default:
          type = 'step';
          if (isSplit) {
            // First unused branch handle on the regular 50px offset grid.
            const used = new Set<number>();
            for (const e of edgesRef.current) {
              if (e.source !== src.id) continue;
              const m = /^source-([\d.]+)$/.exec(e.sourceHandle || '');
              if (m) used.add(Math.round(parseFloat(m[1]) * 10));
            }
            let off = Math.round(w / 2 / 10) * 10;
            for (let o = 0; o <= w; o += 50) {
              if (!used.has(o)) {
                off = o;
                break;
              }
            }
            pos = { x: src.position.x + off - 30, y: src.position.y + h + 40 };
            sourceHandle = `source-${off / 10}`;
          } else if (src.type === 'forcedCommand') {
            pos = { x: src.position.x + (w / 2 - 30), y: src.position.y + h + 40 };
            sourceHandle = 'right'; // forced boxes only expose left/right handles
          }
          if (opts?.branch === 'new' && !isSplit) pos = { ...pos, x: pos.x + 140 };
          break;
      }
      pushHistory();
      const node = makeRFNode(type, pos);
      if (type === 'andSplit' || type === 'orSplit') {
        // Divergence top handles are addressed by offset (handle-<offset/10>).
        targetHandle = `handle-${gridOffset(node.width || 260) / 10}`;
      }
      const edge: AnyEdge = {
        id: `e-${sourceId}-${node.id}`,
        source: sourceId,
        target: node.id,
        sourceHandle,
        targetHandle,
        type: 'grafcet',
      };

      // If we inserted the divergence into an existing bottom connection,
      // replace the old direct edge with source->split->oldTarget chain.
      let finalEdges = [...edgesRef.current, edge];
      if (oldEdgeId && oldEdgeTarget) {
        finalEdges = finalEdges.filter((e) => e.id !== oldEdgeId);
        const splitNode = nodesRef.current.find((n) => n.id === node.id);
        const splitHandle = splitNode ? `source-${gridOffset(splitNode.width || 260) / 10}` : 'source-13';
        finalEdges.push({
          id: `e-${node.id}-${oldEdgeTarget}`,
          source: node.id,
          target: oldEdgeTarget,
          sourceHandle: splitHandle,
          targetHandle: oldEdgeTargetHandle,
          type: 'grafcet',
        });
      }

      // Build final nodes: add the new split node, then ripple oldTarget
      // downstream so it doesn't collide with the inserted split node.
      let finalNodes = [...nodesRef.current.map((n) => ({ ...n, selected: n.id === node.id })), node];
      if (oldEdgeId && oldEdgeTarget) {
        const dst = nodesRef.current.find((n) => n.id === oldEdgeTarget);
        if (dst) {
          const splitHeight = node.height || 16;
          const shift = Math.max(0, node.position.y + splitHeight + 40 - dst.position.y);
          if (shift > 0) {
            const reach = new Set<string>([oldEdgeTarget]);
            const stack = [oldEdgeTarget];
            while (stack.length) {
              const cur = stack.pop()!;
              for (const e of edgesRef.current) {
                if (e.source === cur && !reach.has(e.target)) {
                  reach.add(e.target);
                  stack.push(e.target);
                }
              }
            }
            const forward = (n: AnyNode) => n.position.y >= dst.position.y - 1;
            finalNodes = finalNodes.map((n) =>
              reach.has(n.id) && forward(n)
                ? { ...n, position: { ...n.position, y: n.position.y + shift } }
                : n
            );
          }
        }
      }

      setNodes(finalNodes);
      setEdges(finalEdges);
      setSelectedIds([node.id]);
    },
    [makeRFNode, pushHistory, setEdges, setNodes],
  );

  // Default continuation (NodeEditor "Crear" button): step→transition,
  // transition/join→step/transition, action→chained action, split→step.
  const createNext = useCallback(
    (id: string) => {
      const src = nodesRef.current.find((n) => n.id === id);
      if (!src) return;
      const isJoin =
        src.type === 'andJoin' || src.type === 'orJoin' || src.type === 'andNode' || src.type === 'orNode';
      const preset = isStepType(src.type)
        ? 'transition'
        : isTransitionType(src.type)
          ? 'step'
          : isActionType(src.type)
            ? 'action-right'
            : isJoin
              ? 'transition'
              : 'step';
      createContinuation(id, preset);
    },
    [createContinuation],
  );

  // Preset on an already-connected direction: ask insert-in-branch vs new
  // branch instead of guessing. Free directions create directly.
  const openPresetChooser = useCallback(
    (id: string, preset: string, clientX?: number, clientY?: number) => {
      const src = nodesRef.current.find((n) => n.id === id);
      if (!src) return;
      const out = edgesRef.current.filter((e) => e.source === src.id);
      let occupied: AnyEdge | undefined;
      if (preset === 'action-right') occupied = out.find((e) => e.sourceHandle === 'right');
      else if (preset === 'action-below') occupied = undefined;
      else if (preset === 'and' || preset === 'or' || preset === 'loop') occupied = undefined; // divergences + realimentation create directly, never ask
      else if (src.type === 'forcedCommand') occupied = out[0];
      else if (src.type === 'andSplit' || src.type === 'orSplit') occupied = undefined; // splits always add a branch
      else occupied = out.find((e) => e.sourceHandle === 'bottom');
      if (!occupied) {
        createContinuation(id, preset);
        return;
      }
      setPresetChooser({
        nodeId: id,
        preset,
        edgeId: occupied.id,
        x: Math.max(8, Math.min(window.innerWidth - 270, (clientX ?? window.innerWidth / 2) - 95)),
        y: Math.max(8, Math.min(window.innerHeight - 170, (clientY ?? window.innerHeight / 2) + 10)),
      });
    },
    [createContinuation],
  );

  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.id) openPresetChooser(d.id, String(d.preset || 'step'), d.x, d.y);
    };
    window.addEventListener('gm-create-preset', h);
    return () => window.removeEventListener('gm-create-preset', h);
  }, [openPresetChooser]);

  // Insert intermediate elements on an existing edge (hover "+" on the wire).
  // The downstream component ripples along the insertion axis to make room;
  // the whole insertion is a single undo step.
  const insertOnEdge = useCallback(
    (edgeId: string, chainOverride?: string[]) => {
      if (lockedRef.current) return;
      const edge = edgesRef.current.find((e) => e.id === edgeId);
      if (!edge) return;
      const src = nodesRef.current.find((n) => n.id === edge.source);
      const dst = nodesRef.current.find((n) => n.id === edge.target);
      if (!src || !dst) return;
      const chain = chainOverride?.length ? chainOverride : insertionChain(src.type, dst.type);
      const axis = (
        edge.sourceHandle === 'right'
          ? 'right'
          : edge.sourceHandle === 'left'
            ? 'left'
            : edge.sourceHandle === 'top'
              ? 'up'
              : 'down'
      ) as 'down' | 'right' | 'up' | 'left';
      const srcSize = nodeSize(src as any);
      const spineOff = (t: string, w: number) => (isTransitionType(t) ? 30 : w / 2);
      const srcSpine =
        axis === 'down' || axis === 'up' ? src.position.x + spineOff(src.type, srcSize.w) : src.position.y + srcSize.h / 2;
      pushHistory();
      const newNodes: AnyNode[] = [];
      let cursor =
        axis === 'down'
          ? src.position.y + srcSize.h + 40
          : axis === 'up'
            ? src.position.y - 40
            : axis === 'right'
              ? src.position.x + srcSize.w + 40
              : src.position.x - 40;
      for (const t of chain) {
        const raw = makeRFNode(t, { x: 0, y: 0 });
        const sz = nodeSize(raw as any);
        const w = raw.width || sz.w;
        const h = raw.height || sz.h;
        let pos: { x: number; y: number };
        if (axis === 'down') {
          pos = { x: srcSpine - spineOff(t, w), y: cursor };
          cursor += h + 40;
        } else if (axis === 'up') {
          pos = { x: srcSpine - spineOff(t, w), y: cursor - h };
          cursor -= h + 40;
        } else if (axis === 'right') {
          pos = { x: cursor, y: srcSpine - h / 2 };
          cursor += w + 40;
        } else {
          pos = { x: cursor - w, y: srcSpine - h / 2 };
          cursor -= w + 40;
        }
        newNodes.push({ ...raw, position: pos });
      }
      const axisSrc = axis === 'down' ? 'bottom' : axis === 'up' ? 'top' : axis === 'right' ? 'right' : 'left';
      const axisDst = axis === 'down' ? 'top' : axis === 'up' ? 'bottom' : axis === 'right' ? 'left' : 'right';
      const seq = [src, ...newNodes, dst];
      const newEdges: AnyEdge[] = [];
      for (let i = 0; i < seq.length - 1; i++) {
        const a = seq[i];
        const b = seq[i + 1];
        const first = i === 0;
        const last = i === seq.length - 2;
        newEdges.push({
          id: `e-${a.id}-${b.id}`,
          source: a.id,
          target: b.id,
          sourceHandle: first ? edge.sourceHandle || axisSrc : isActionType(a.type) ? 'right' : axisSrc,
          targetHandle:
            last && edge.targetHandle ? edge.targetHandle : isActionType(b.type) ? (axis === 'left' ? 'right' : 'left') : axisDst,
          type: 'grafcet',
        });
      }
      // Ripple downstream along the axis so the inserted chain fits.
      const lastNew = newNodes[newNodes.length - 1];
      const lastSize = nodeSize(lastNew as any);
      const dstSize = nodeSize(dst as any);
      let shift = 0;
      if (axis === 'down') shift = Math.max(0, lastNew.position.y + lastSize.h + 40 - dst.position.y);
      else if (axis === 'up') shift = Math.max(0, dst.position.y + dstSize.h + 40 - lastNew.position.y);
      else if (axis === 'right') shift = Math.max(0, lastNew.position.x + lastSize.w + 40 - dst.position.x);
      else shift = Math.max(0, dst.position.x + dstSize.w + 40 - lastNew.position.x);
      const moved = new Map(nodesRef.current.map((n) => [n.id, n]));
      if (shift > 0) {
        const reach = new Set<string>([dst.id]);
        const stack = [dst.id];
        while (stack.length) {
          const cur = stack.pop()!;
          for (const e of edgesRef.current) {
            if (e.source === cur && !reach.has(e.target)) {
              reach.add(e.target);
              stack.push(e.target);
            }
          }
        }
        const dx = axis === 'right' ? shift : axis === 'left' ? -shift : 0;
        const dy = axis === 'down' ? shift : axis === 'up' ? -shift : 0;
        const forward = (n: AnyNode) => {
          const s = nodeSize(n as any);
          if (axis === 'down') return n.position.y >= dst.position.y - 1;
          if (axis === 'up') return n.position.y + s.h <= dst.position.y + dstSize.h + 1;
          if (axis === 'right') return n.position.x >= dst.position.x - 1;
          return n.position.x + s.w <= dst.position.x + dstSize.w + 1;
        };
        const shiftIds = new Set([...reach].filter((id) => forward(moved.get(id)!)));
        for (const n of nodesRef.current) {
          if (n.type !== 'boxNode' || shiftIds.has(n.id)) continue;
          const bw = Number(n.data?.width || 360);
          const bh = Number(n.data?.height || 240);
          for (const sid of shiftIds) {
            const m = moved.get(sid)!;
            const ms = nodeSize(m as any);
            const cx = m.position.x + ms.w / 2;
            const cy = m.position.y + ms.h / 2;
            if (cx >= n.position.x && cx <= n.position.x + bw && cy >= n.position.y && cy <= n.position.y + bh) {
              shiftIds.add(n.id);
              break;
            }
          }
        }
        for (const id of shiftIds) {
          const n = moved.get(id)!;
          moved.set(id, { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } });
        }
      }
      setNodes([
        ...[...moved.values()].map((n) => ({ ...n, selected: false })),
        ...newNodes.map((n) => ({ ...n, selected: n.id === lastNew.id })),
      ]);
      setEdges([...edgesRef.current.filter((e) => e.id !== edge.id), ...newEdges]);
      setSelectedIds([lastNew.id]);
    },
    [makeRFNode, pushHistory, setEdges, setNodes],
  );

  // The user always picks what to insert (no automatic guessing): the wire
  // "+" button and the EdgeEditor button open a chooser near the edge.
  const openInsertChooser = useCallback(
    (edgeId: string, flowPoint?: { x: number; y: number }) => {
      const edge = edgesRef.current.find((e) => e.id === edgeId);
      if (!edge) return;
      const src = nodesRef.current.find((n) => n.id === edge.source);
      const dst = nodesRef.current.find((n) => n.id === edge.target);
      if (!src || !dst) return;
      const ss = nodeSize(src as any);
      const ds = nodeSize(dst as any);
      const mid =
        flowPoint ??
        {
          x: (src.position.x + ss.w / 2 + (dst.position.x + ds.w / 2)) / 2,
          y: (src.position.y + ss.h / 2 + (dst.position.y + ds.h / 2)) / 2,
        };
      const screen = rf.flowToScreenPosition(mid);
      setInsertChooser({
        edgeId,
        x: Math.max(8, Math.min(window.innerWidth - 220, screen.x - 95)),
        y: Math.max(8, Math.min(window.innerHeight - 190, screen.y - 16)),
      });
    },
    [rf],
  );

  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.edgeId) openInsertChooser(d.edgeId, d.point);
    };
    window.addEventListener('gm-insert-edge', h);
    return () => window.removeEventListener('gm-insert-edge', h);
  }, [openInsertChooser]);

  // ---- RF handlers -------------------------------------------------------------
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const removing = changes.some((c) => c.type === 'remove');
      if (removing) pushHistory();
      setNodes(applyNodeChanges(changes, nodesRef.current) as AnyNode[]);
    },
    [pushHistory, setNodes],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      if (changes.some((c) => c.type === 'remove')) pushHistory();
      setEdges(applyEdgeChanges(changes, edgesRef.current) as AnyEdge[]);
    },
    [pushHistory, setEdges],
  );
  const onSelectionChange = useCallback(
    ({ nodes: sel, edges: selEdges }: { nodes: AnyNode[]; edges: AnyEdge[] }) => {
      const ids = sel.map((n) => n.id);
      setSelectedIds((prev) =>
        prev.length === ids.length && prev.every((v, i) => v === ids[i]) ? prev : ids,
      );
      setSelectedEdgeId(selEdges.length === 1 ? selEdges[0].id : null);
    },
    [],
  );

  // Resize/bend drags in node/edge components bridge here for one undo step.
  useEffect(() => {
    const h = () => pushHistory();
    window.addEventListener('gm-resize-start', h);
    window.addEventListener('gm-edge-drag-start', h);
    return () => {
      window.removeEventListener('gm-resize-start', h);
      window.removeEventListener('gm-edge-drag-start', h);
    };
  }, [pushHistory]);

  // Magnetic alignment: snap dragged node edges/centres to other nodes.
  const onNodeDrag = useCallback(
    (_e: any, node: AnyNode) => {
      const zoom = rf.getZoom() || 1;
      const th = 6 / Math.max(zoom, 0.05);
      const me = nodesRef.current.find((n) => n.id === node.id) || node;
      const ms = nodeSize(me as any);
      const others = nodesRef.current.filter((n) => n.id !== node.id);
      let x = node.position.x;
      let y = node.position.y;
      let gx: number | null = null;
      let gy: number | null = null;
      const myXs = [x, x + ms.w / 2, x + ms.w];
      const myYs = [y, y + ms.h / 2, y + ms.h];
      let bestX: { d: number; at: number } | null = null;
      let bestY: { d: number; at: number } | null = null;
      for (const o of others) {
        const os = nodeSize(o as any);
        const oxs = [o.position.x, o.position.x + os.w / 2, o.position.x + os.w];
        const oys = [o.position.y, o.position.y + os.h / 2, o.position.y + os.h];
        for (const ox of oxs)
          for (const mx of myXs) {
            const d = ox - mx;
            if (Math.abs(d) <= th && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: ox };
          }
        for (const oy of oys)
          for (const my of myYs) {
            const d = oy - my;
            if (Math.abs(d) <= th && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: oy };
          }
      }
      if (bestX) { x += bestX.d; gx = bestX.at; }
      if (bestY) { y += bestY.d; gy = bestY.at; }
      setGuides((g) => (g.x === gx && g.y === gy ? g : { x: gx, y: gy }));
      if (bestX || bestY) {
        setNodes(
          nodesRef.current.map((n) =>
            n.id === node.id ? { ...n, position: { x: Math.round(x), y: Math.round(y) } } : n,
          ),
        );
      }
    },
    [rf, setNodes],
  );

  const alignSelected = useCallback(
    (mode: 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom') => {
      if (lockedRef.current) return;
      const sel = nodesRef.current.filter((n) => selectedIds.includes(n.id));
      if (sel.length < 2) return;
      pushHistory();
      const items = sel.map((n) => ({ n, s: nodeSize(n as any) }));
      const minX = Math.min(...items.map((i) => i.n.position.x));
      const maxX = Math.max(...items.map((i) => i.n.position.x + i.s.w));
      const minY = Math.min(...items.map((i) => i.n.position.y));
      const maxY = Math.max(...items.map((i) => i.n.position.y + i.s.h));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      setNodes(
        nodesRef.current.map((n) => {
          if (!selectedIds.includes(n.id)) return n;
          const s = nodeSize(n as any);
          let { x, y } = n.position;
          if (mode === 'left') x = minX;
          if (mode === 'centerH') x = Math.round(cx - s.w / 2);
          if (mode === 'right') x = maxX - s.w;
          if (mode === 'top') y = minY;
          if (mode === 'centerV') y = Math.round(cy - s.h / 2);
          if (mode === 'bottom') y = maxY - s.h;
          return { ...n, position: { x: Math.round(x), y: Math.round(y) } };
        }),
      );
    },
    [locked, pushHistory, selectedIds, setNodes],
  );

  const lastBendHistory = useRef(0);
  const patchEdge = useCallback(
    (edgeId: string, patch: Record<string, any>) => {
      if (lockedRef.current) return;
      const bendOnly = Object.keys(patch).length === 1 && patch.bend !== undefined;
      const now = Date.now();
      if (!bendOnly || now - lastBendHistory.current > 1200) {
        pushHistory();
        lastBendHistory.current = now;
      }
      const { bend, ...rest } = patch;
      setEdges(
        edgesRef.current.map((e) =>
          e.id === edgeId
            ? { ...e, ...rest, ...(bend !== undefined ? { data: { ...(e.data || {}), bend } } : {}) }
            : e,
        ),
      );
    },
    [pushHistory, setEdges],
  );

  const deleteEdge = useCallback(
    (edgeId: string) => {
      if (lockedRef.current) return;
      pushHistory();
      setEdges(edgesRef.current.filter((e) => e.id !== edgeId));
      setSelectedEdgeId(null);
    },
    [pushHistory, setEdges],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (lockedRef.current) return;
      if (!conn.source || !conn.target) return;
      if (edgesRef.current.some((e) => e.source === conn.source && e.target === conn.target && e.sourceHandle === conn.sourceHandle && e.targetHandle === conn.targetHandle)) return;
      pushHistory();
      const edge: AnyEdge = {
        id: `e-${conn.source}-${conn.target}`,
        source: conn.source,
        target: conn.target,
        sourceHandle: conn.sourceHandle || undefined,
        targetHandle: conn.targetHandle || undefined,
        type: 'grafcet',
      };
      setEdges([...edgesRef.current, edge]);
    },
    [pushHistory, setEdges],
  );
  const onBeforeDelete = useCallback(async () => {
    const a = document.activeElement as HTMLElement | null;
    if (a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable)) return false;
    return true;
  }, []);

  const patchNode = useCallback(
    (id: string, dataPatch: Record<string, any>, newType?: string) => {
      if (lockedRef.current) return;
      const cur = nodesRef.current.find((n) => n.id === id);
      if (!cur) return;
      const changed =
        (newType != null && newType !== cur.type) ||
        Object.entries(dataPatch).some(([k, v]) => JSON.stringify(cur.data?.[k]) !== JSON.stringify(v));
      if (!changed) return; // e.g. editor commit on blur without edits: no history entry
      pushHistory();
      setNodes(
        nodesRef.current.map((n) => {
          if (n.id !== id) return n;
          const type = newType || n.type;
          const data = { ...n.data, ...dataPatch };
          // Editing the label re-fits the box to the text unless width was set explicitly.
          if (
            data.label !== n.data?.label &&
            dataPatch.measuredWidth === n.data?.measuredWidth
          ) {
            delete data.measuredWidth;
          }
          const { w, h } = nodeSize({ ...n, type, data });
          return { ...n, type, data, width: type === 'text' ? n.width : w, height: type === 'text' ? n.height : h };
        }),
      );
    },
    [pushHistory, setNodes],
  );

  const deleteNode = useCallback(
    (id: string) => {
      if (lockedRef.current) return;
      pushHistory();
      const node = nodesRef.current.find((n) => n.id === id);
      const isChainNode = node ? isStepType(node.type) || isTransitionType(node.type) : false;

      const inEdges = edgesRef.current.filter((e) => e.target === id);
      const outEdges = edgesRef.current.filter((e) => e.source === id);

      let newEdges = edgesRef.current.filter((e) => e.source !== id && e.target !== id);

      if (isChainNode && inEdges.length > 0 && outEdges.length > 0) {
        // Splice the deleted node out of the chain: connect each incoming
        // source directly to each outgoing target, preserving the line.
        for (const inEdge of inEdges) {
          for (const outEdge of outEdges) {
            newEdges.push({
              id: `e-${inEdge.source}-${outEdge.target}-${uid('splice')}`,
              source: inEdge.source,
              target: outEdge.target,
              sourceHandle: inEdge.sourceHandle,
              targetHandle: outEdge.targetHandle,
              type: 'grafcet',
            });
          }
        }
      }

      setNodes(nodesRef.current.filter((n) => n.id !== id));
      setEdges(newEdges);
      setSelectedIds([]);
    },
    [pushHistory, setEdges, setNodes],
  );

  // ---- simulation (Phase 2) ---------------------------------------------------
  // Entering simulation locks the diagram through the existing `locked`
  // mechanism (one effect already syncs lockedRef + window.__gmLocked), so
  // preset bars, resize handles, dragging and connecting are all disabled
  // with no extra wiring. Exiting restores the user's own lock choice.
  // Live value = manual base inputs overlaid by active structured Action rows;
  // a manual edit to a driven symbol overrides it until that action output
  // changes again.
  const simLiveInputs = useMemo(
    () =>
      simMode && simCompiled && simState
        ? effectiveSimInputs(
            simInputs,
            activeActionOutputs(simCompiled.actions, simState),
            simOverrides,
          )
        : simInputs,
    [simMode, simCompiled, simState, simInputs, simOverrides],
  );

  const setSimInput = useCallback(
    (name: string, value: number) => {
      const key = String(name).trim().toUpperCase();
      const base = { ...simInputsRef.current, [key]: value };
      simInputsRef.current = base;
      setSimInputs(base);
      const outputs =
        simCompiled && simStateRef.current
          ? activeActionOutputs(simCompiled.actions, simStateRef.current)
          : {};
      const nextOverrides = new Set(simOverridesRef.current);
      if (Object.prototype.hasOwnProperty.call(outputs, key)) nextOverrides.add(key);
      else nextOverrides.delete(key);
      simOverridesRef.current = nextOverrides;
      setSimOverrides(nextOverrides);
    },
    [simCompiled],
  );

  // Mirror the live sim state into node data so the renderers can paint
  // active steps / on-actions / conflicts. Runtime fields (__sim*) are
  // stripped from saves by fileFromRF and when leaving simulation.
  const applySimVisuals = useCallback(
    (s: SimState) => {
      setNodes(
        nodesRef.current.map((n) => {
          const active = isStepType(n.type) && s.activeSteps.has(n.id);
          const actionOn = isActionType(n.type) && !!s.actions.get(n.id)?.on;
          const conflict = s.conflicts.includes(n.id);
          return { ...n, data: { ...n.data, __simActive: active || actionOn, __simConflict: conflict } };
        }),
      );
    },
    [setNodes],
  );

  const enterSimulation = useCallback(() => {
    if (lockedRef.current || simMode) return;
    const compiled = compileDiagram(currentFile);
    if (!compiled.steps.length) return; // nothing to simulate
    simLockPrev.current = !!locked; // restore the user's choice on exit
    setSimCompiled(compiled);
    setSimInputMeta(collectSimInputMeta(compiled));
    setSimInputs({});
    simInputsRef.current = {};
    const overrides = new Set<string>();
    simOverridesRef.current = overrides;
    setSimOverrides(overrides);
    simStateRef.current = createInitialState(compiled);
    setSimState(simStateRef.current);
    applySimVisuals(simStateRef.current);
    setSimRunning(false);
    setSimMode(true);
    setSymbolsDockOpen(true); // variables live in the I/O column now
    setLocked(true); // one switch disables every editing affordance
  }, [currentFile, locked, simMode, setLocked, applySimVisuals]);

  const stripSimFields = useCallback(() => {
    setNodes(
      nodesRef.current.map((n) => {
        if (!n.data || (!('__simActive' in n.data) && !('__simConflict' in n.data))) return n;
        const { __simActive: _a, __simConflict: _c, ...data } = n.data;
        return { ...n, data };
      }),
    );
  }, [setNodes]);

  const exitSimulation = useCallback(() => {
    setSimMode(false);
    setSimRunning(false);
    setSimState(null);
    simStateRef.current = null;
    setSimCompiled(null);
    const overrides = new Set<string>();
    simOverridesRef.current = overrides;
    setSimOverrides(overrides);
    setLocked(!!simLockPrev.current); // back to the user's own lock state
    stripSimFields();
  }, [setLocked, stripSimFields]);
  simExitRef.current = exitSimulation;

  const simTick = useCallback(() => {
    if (!simCompiled || !simStateRef.current) return;
    const prevOutputs = activeActionOutputs(simCompiled.actions, simStateRef.current);
    const live = effectiveSimInputs(simInputsRef.current, prevOutputs, simOverridesRef.current);
    const next = tick(simStateRef.current, simCompiled, live, TICK_SECONDS);
    const nextOutputs = activeActionOutputs(simCompiled.actions, next);
    let nextOverrides = simOverridesRef.current;
    let changedOverrides = false;
    const names = new Set([...Object.keys(prevOutputs), ...Object.keys(nextOutputs)]);
    for (const name of names) {
      if (prevOutputs[name] !== nextOutputs[name] && nextOverrides.has(name)) {
        if (!changedOverrides) {
          nextOverrides = new Set(nextOverrides);
          changedOverrides = true;
        }
        nextOverrides.delete(name);
      }
    }
    if (changedOverrides) {
      simOverridesRef.current = nextOverrides;
      setSimOverrides(nextOverrides);
    }
    simStateRef.current = next;
    setSimState(next);
    applySimVisuals(next);
  }, [simCompiled, applySimVisuals]);

  const simReset = useCallback(() => {
    if (!simCompiled) return;
    const s = createInitialState(simCompiled);
    simStateRef.current = s;
    setSimState(s);
    const overrides = new Set<string>();
    simOverridesRef.current = overrides;
    setSimOverrides(overrides);
    applySimVisuals(s);
  }, [simCompiled, applySimVisuals]);

  // Run loop: each tick advances TICK_SECONDS of simulated time; the wall-clock
  // interval scales with simSpeed so 1× runs in real time (2 s = 2 s).
  useEffect(() => {
    if (!simMode || !simRunning || !simCompiled) return;
    const iv = window.setInterval(() => simTick(), simTickIntervalMs(simSpeed));
    return () => window.clearInterval(iv);
  }, [simMode, simRunning, simSpeed, simCompiled, simTick]);

  // Shared by the I/O modal and the left dock: update state + save to disk.
  const persistSymbols = useCallback(
    (list: SymbolEntry[]) => {
      setSymbols(list);
      const rec = records.find((r) => r.id === currentId);
      if (!rec) return;
      const file = { ...currentFile, meta: { ...(currentFile.meta || {}), symbols: list } };
      void repoRef.current
        .save({ ...rec, file })
        .then((saved) => upsertRecord(saved))
        .catch(() => {});
    },
    [currentFile, currentId, records, upsertRecord],
  );

  // Inputs the diagram itself references (tag-like identifiers in its
  // receptivities) — offered to be added to the symbol table in one click.
  const detectedInputMeta = useMemo(() => {
    try {
      return collectSimInputMeta(compileDiagram(currentFile));
    } catch {
      return [] as SimInputMeta[];
    }
  }, [currentFile]);

  const detectedMissing = useMemo(
    () => detectedInputMeta.filter((m) => !symbols.some((s) => s.name.trim().toUpperCase() === m.name)),
    [detectedInputMeta, symbols],
  );

  const detectedSymbols = useMemo(
    () =>
      detectedMissing.map((m) => ({
        name: m.name,
        description: '',
        address: '',
        kind: m.numeric ? 'variable' : 'input',
      })) as SymbolEntry[],
    [detectedMissing],
  );

  // ---- clipboard ---------------------------------------------------------------
  const copySelected = useCallback(() => {
    const sel = nodesRef.current.filter((n) => n.selected || selectedIds.includes(n.id));
    if (!sel.length) return;
    const ids = new Set(sel.map((n) => n.id));
    clipboardRef.current = {
      nodes: clone(sel),
      edges: clone(edgesRef.current.filter((e) => ids.has(e.source) && ids.has(e.target))),
    };
  }, [selectedIds]);

  const pasteClipboard = useCallback(() => {
    if (lockedRef.current) return;
    const cb = clipboardRef.current;
    if (!cb?.nodes.length) return;
    pushHistory();
    const map = new Map<string, string>();
    const newNodes = cb.nodes.map((n) => {
      const id = uid(PREFIX[n.type] || 'node');
      map.set(n.id, id);
      return {
        ...clone(n),
        id,
        position: { x: n.position.x + 40, y: n.position.y + 40 },
      };
    });
    const newEdges = cb.edges.map((e) => ({
      ...clone(e),
      id: `e-${map.get(e.source)}-${map.get(e.target)}`,
      source: map.get(e.source)!,
      target: map.get(e.target)!,
    }));
    setNodes([...nodesRef.current.map((n) => ({ ...n, selected: false })), ...newNodes.map((n) => ({ ...n, selected: true }))]);
    setEdges([...edgesRef.current, ...newEdges]);
    setSelectedIds(newNodes.map((n) => n.id));
  }, [pushHistory, setEdges, setNodes]);

  // ---- keyboard ------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      const el = e.target as HTMLElement;
      const typing = !!el && (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable);
      if (e.key === 'Escape') {
        if (simMode) {
          // In simulation mode Esc leaves the simulator first, not the dialogs.
          e.preventDefault();
          exitSimulation();
          return;
        }
        setExportOpen(false);
        setLibraryOpen(false);
        setShortcutsOpen(false);
        setTidyOpen(false);
        setConfirmNew(false);
        setConfirmCloseOthers(false);
        setInsertChooser(null);
        setPresetChooser(null);
        setOverflowOpen(false);
        return;
      }
      if (e.ctrlKey && e.code === 'Space') {
        const nid = document.querySelector('.react-flow__node.selected')?.getAttribute('data-id');
        if (nid) {
          e.preventDefault();
          setPickerNodeId(nid);
        }
        return;
      }
      if (typing) return;
      if (simMode) {
        // Simulation transport: Space = single step, Enter = start/stop.
        if (e.key === ' ' || e.code === 'Space') {
          e.preventDefault();
          simTick();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          setSimRunning((v) => !v);
          return;
        }
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (lockedRef.current) return;
        const ids = nodesRef.current.filter((n) => n.selected).map((n) => n.id);
        if (ids.length > 0) {
          for (const id of ids) {
            deleteNode(id);
          }
        } else if (selectedEdgeId) {
          deleteEdge(selectedEdgeId);
        }
        return;
      }
      if (e.key === '+' || e.key === '=') { rf.zoomIn({ duration: 180 }); return; }
      if (e.key === '-') { rf.zoomOut({ duration: 180 }); return; }
      const mod = e.ctrlKey || e.metaKey;
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        const type = ALT_SPAWN[Number(e.key) - 1];
        if (type) addNode(type, true);
        return;
      }
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'c') { e.preventDefault(); copySelected(); }
      else if (k === 'v') { e.preventDefault(); pasteClipboard(); }
      else if (k === 'x') {
        e.preventDefault();
        copySelected();
        if (lockedRef.current) return;
        pushHistory();
        const ids = new Set(nodesRef.current.filter((n) => n.selected).map((n) => n.id));
        setNodes(nodesRef.current.filter((n) => !ids.has(n.id)));
        setEdges(edgesRef.current.filter((e2) => !ids.has(e2.source) && !ids.has(e2.target)));
      } else if (k === 'a') {
        e.preventDefault();
        setNodes(nodesRef.current.map((n) => ({ ...n, selected: true })));
        setSelectedIds(nodesRef.current.map((n) => n.id));
      } else if (k === 'e') { e.preventDefault(); setExportOpen(true); }
      else if (k === 'h') { e.preventDefault(); setFindOpen(true); }
      else if (k === 's' && e.shiftKey) { e.preventDefault(); setSaveAsOpen(true); }
      else if (k === 's') { e.preventDefault(); void saveNow(true); }
      else if (e.key === '0') { e.preventDefault(); rf.fitView({ padding: 0.2, duration: 300 }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addNode, copySelected, pasteClipboard, deleteEdge, deleteNode, exitSimulation, pushHistory, redo, rf, saveNow, selectedEdgeId, setEdges, setNodes, simMode, simTick, undo]);

  // ---- library actions -------------------------------------------------------------
  const refreshRecords = useCallback(async () => {
    try {
      setRecords(await repoRef.current.list());
    } catch {}
  }, []);

  const refreshTrash = useCallback(async () => {
    try {
      setTrashEntries((await repoRef.current.listTrash?.()) ?? []);
    } catch {
      setTrashEntries([]);
    }
  }, []);

  // Opening the library rescans the folder so external renames/additions/
  // deletions are reflected without restarting the app.
  const openLibrary = useCallback(() => {
    setLibraryOpen(true);
    void refreshRecords();
    void refreshTrash();
  }, [refreshRecords, refreshTrash]);

  const handleNew = useCallback(() => {
    if (saveStatus === 'unsaved') setConfirmNew(true);
    else createNewDiagram();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveStatus]);

  const createNewDiagram = useCallback(async () => {
    setConfirmNew(false);
    setLibraryOpen(false);
    const rec = makeRecord(undefined, folderFilter ?? currentFolder ?? '');
    openRecord(rec);
    try {
      const saved = await repoRef.current.save(rec);
      setCurrentId(saved.id);
      setCurrentMtime(saved.mtime ?? null);
      storage.setCurrentId(saved.id);
      upsertRecord(saved);
      setSaveStatus('saved');
      setLastSavedAt(saved.updatedAt || null);
    } catch {}
  }, [currentFolder, folderFilter, openRecord, upsertRecord]);

  const openRecordAndClose = useCallback(
    (rec: DiagramRecord) => {
      openRecord(rec);
      setLibraryOpen(false);
    },
    [openRecord],
  );

  const deleteRecord = useCallback(
    async (id: string) => {
      const target = records.find((r) => r.id === id);
      if (target) await repoRef.current.remove(target); // soft-delete: moves to trash
      await refreshRecords();
      await refreshTrash();
      if (id === currentId || slugify(records.find((r) => r.id === id)?.title || '') === currentId) {
        const rec = makeRecord();
        openRecord(rec);
      }
    },
    [currentId, openRecord, records, refreshRecords, refreshTrash],
  );

  const restoreTrashEntry = useCallback(
    async (entry: TrashEntry) => {
      await repoRef.current.restoreTrash?.(entry);
      await refreshRecords();
      await refreshTrash();
    },
    [refreshRecords, refreshTrash],
  );

  const purgeTrashEntry = useCallback(
    async (entry: TrashEntry) => {
      await repoRef.current.purgeTrash?.(entry);
      await refreshTrash();
    },
    [refreshTrash],
  );

  // One-click backup: ZIP of every .grafcetio in the library (+ symbols file).
  const handleBackup = useCallback(async () => {
    const files = await repoRef.current.backupFiles?.().catch(() => []);
    if (!files?.length) {
      showSaveToast('err', tr('saveFailed'));
      return;
    }
    const enc = new TextEncoder();
    const zip = storeZip(files.map((f) => ({ name: f.name, data: enc.encode(f.data) })));
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const fileName = `grafcetmaker-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
    const api = window.grafcetDesktop;
    if (api?.writeBinaryFile && repoRef.current.kind === 'electron') {
      const dir = storage.getElectronDir();
      const path = dir ? `${dir.replace(/[\\/]+$/, '')}/${fileName}` : fileName;
      await api.writeBinaryFile(path, zip);
    } else {
      const blob = new Blob([zip], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    showSaveToast('ok', `${tr('backupSaved')} — ${fileName}`);
  }, [showSaveToast, tr]);

  // Export the I/O symbol table to the PLC vendor format (Siemens: TIA .xlsx
  // workbook; others: CSV). Round-trips through the importer.
  const exportSymbolsCsv = useCallback(
    async (vendor: PlcVendor, fmt: PlcFormat = 'csv') => {
      const api = window.grafcetDesktop;
      const dir = storage.getElectronDir();
      const inLibrary = (name: string) => `${dir.replace(/[\\/]+$/, '')}/${name}`;
      const electron = !!(api && dir && repoRef.current.kind === 'electron');
      if (vendor === 'siemens' && fmt === 'xlsx') {
        const bytes = buildSiemensXlsx(symbols);
        const fileName = 'symbols-siemens.xlsx';
        if (api?.writeBinaryFile && electron) {
          await api.writeBinaryFile(inLibrary(fileName), bytes);
        } else {
          downloadBlob(
            new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
            fileName,
          );
        }
        showSaveToast('ok', fileName);
        return;
      }
      const text =
        vendor === 'siemens'
          ? fmt === 'sdf'
            ? buildSiemensSdf(symbols)
            : buildSiemensXml(symbols)
          : fmt === 'xml'
            ? buildBrandXml(symbols)
            : symbolsToPlcCsv(symbols, vendor);
      const fileName =
        vendor === 'siemens' ? `symbols-siemens.${fmt}` : fmt === 'xml' ? `symbols-${vendor}.xml` : `symbols-${vendor}.csv`;
      if (api?.writeTextFile && electron) {
        await api.writeTextFile(inLibrary(fileName), text);
      } else {
        downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), fileName);
      }
      showSaveToast('ok', fileName);
    },
    [showSaveToast, symbols],
  );

  const duplicateRecord = useCallback(
    async (src: DiagramRecord) => {
      const file = clone(src.file);
      file.meta = { ...(file.meta || {}), title: `${src.title} ${tr('duplicate')}` };
      const rec: DiagramRecord = {
        id: uid('local'),
        title: file.meta.title!,
        file,
        updatedAt: new Date().toISOString(),
        tags: [...(src.tags || [])],
        folder: src.folder || '',
      };
      const saved = await repoRef.current.save(rec);
      upsertRecord(saved);
    },
    [tr, upsertRecord],
  );

  const renameRecord = useCallback(
    async (id: string, newTitle: string) => {
      const rec = records.find((r) => r.id === id);
      if (!rec) return;
      const file = clone(rec.file);
      file.meta = { ...(file.meta || {}), title: newTitle };
      if (id === currentId) {
        setTitle(newTitle);
      }
      const next: DiagramRecord = { ...rec, title: newTitle, file, path: rec.path, folder: rec.folder };
      const saved = await repoRef.current.save(next);
      if (id === currentId) {
        setCurrentId(saved.id);
        setCurrentPath(saved.path);
        setCurrentFolder(saved.folder || '');
      }
      upsertRecord({ ...saved, title: newTitle });
    },
    [currentId, records, upsertRecord],
  );

  const importFile = useCallback(
    async (f: File) => {
      try {
        const text = await f.text();
        const file = sanitizeImport(JSON.parse(text));
        if (!file.meta?.title) file.meta = { ...(file.meta || {}), title: f.name.replace(/\.grafcetio$/i, '') };
        const rec: DiagramRecord = {
          id: uid('local'),
          title: file.meta?.title || f.name,
          file,
          updatedAt: new Date().toISOString(),
          tags: file.meta?.tags || [],
          folder: folderFilter ?? currentFolder ?? '',
        };
        const saved = await repoRef.current.save(rec);
        upsertRecord(saved);
        openRecord(saved);
        setLibraryOpen(false);
      } catch (e) {
        console.error(e);
        alert(String(e));
      }
    },
    [currentFolder, folderFilter, openRecord, upsertRecord],
  );

  const doSaveAs = useCallback(
    async (newTitle: string, folder: string, pathOverride?: string) => {
      const file = {
        ...clone(currentFile),
        meta: { ...(currentFile.meta || {}), title: newTitle, pinned: false },
      };
      const rec: DiagramRecord = {
        id: uid('local'),
        title: newTitle,
        file,
        updatedAt: new Date().toISOString(),
        tags,
        folder,
        path: pathOverride,
      };
      const saved = await repoRef.current.save(rec);
      setSaveAsOpen(false);
      setSaveConflict(false);
      conflictRef.current = false;
      upsertRecord(saved);
      openRecord(saved);
      showSaveToast('ok', `${tr('saveOk')} — ${saved.title}`);
    },
    [currentFile, openRecord, showSaveToast, tags, tr, upsertRecord],
  );

  const togglePin = useCallback(
    async (rec: DiagramRecord) => {
      const file = clone(rec.file);
      file.meta = { ...(file.meta || {}), pinned: !rec.file.meta?.pinned };
      try {
        const saved = await repoRef.current.save({ ...rec, file });
        upsertRecord(saved);
      } catch (e) {
        console.error(e);
        if (e instanceof SaveConflictError || (e as any)?.code === 'GM_CONFLICT') {
          conflictRef.current = true;
          setSaveConflict(true);
        } else {
          showSaveToast('err', tr('saveFailed'));
        }
      }
    },
    [showSaveToast, tr, upsertRecord],
  );

  const openHistory = useCallback(async (rec: DiagramRecord) => {
    const entries = await repoRef.current.listHistory(rec).catch(() => []);
    setHistoryState({ rec, entries });
  }, []);

  const restoreHistory = useCallback(
    async (entry: VersionEntry) => {
      if (!historyState) return;
      try {
        await repoRef.current.addHistory(historyState.rec, historyState.rec.file);
      } catch {}
      pushHistory();
      const f = entry.file;
      const { nodes: n, edges: e } = rfFromFile(f);
      setNodes(n);
      setEdges(e);
      setTitle(f.meta?.title || historyState.rec.title);
      setSymbols(f.meta?.symbols || []);
      setTagsText((f.meta?.tags || []).join(', '));
      setHistoryState(null);
    },
    [historyState, pushHistory, setEdges, setNodes],
  );

  const applySymbol = useCallback(
    (sym: SymbolEntry, field: PickerField) => {
      if (!pickerNodeId) return;
      patchNode(pickerNodeId, field === 'comment' ? { comment: sym.name } : { label: sym.name });
      setPickerNodeId(null);
    },
    [patchNode, pickerNodeId],
  );

  // External .grafcetio opens (file association / second instance).
  useEffect(() => {
    const api = window.grafcetDesktop;
    if (!api?.onOpenFile) return;
    api.onOpenFile(async (path) => {
      try {
        const fresh = await repoRef.current.list().catch(() => []);
        const existing = fresh.find((r) => r.path && toPosixPath(r.path) === toPosixPath(path));
        if (existing) {
          setRecords(fresh);
          openRecord(existing);
          return;
        }
        const text = await api.readTextFile(path);
        const file = sanitizeImport(JSON.parse(text));
        const dir = storage.getElectronDir();
        let folder = '';
        if (dir) {
          const normP = path.replace(/\\/g, '/');
          const normD = dir.replace(/\\/g, '/').replace(/\/$/, '');
          if (normP.toLowerCase().startsWith(normD.toLowerCase())) {
            const rel = normP.slice(normD.length + 1);
            folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
          }
        }
        const base = path.split(/[\\/]/).pop()?.replace(/\.grafcetio$/i, '') || 'grafcet';
        const rec: DiagramRecord = {
          id: uid('local'),
          title: file.meta?.title || base,
          file,
          updatedAt: new Date().toISOString(),
          tags: file.meta?.tags || [],
          folder,
          path,
        };
        const saved = await repoRef.current.save(rec);
        upsertRecord(saved);
        openRecord(saved);
      } catch (err) {
        console.error(err);
      }
    });
  }, [openRecord, upsertRecord]);

  const openInNewWindow = useCallback(
    async (rec: DiagramRecord) => {
      const api = window.grafcetDesktop;
      if (api?.openNewWindow) {
        await api.openNewWindow({ path: rec.path, recordId: rec.id });
      } else {
        window.open(
          `${location.pathname}?recordId=${encodeURIComponent(rec.id)}`,
          '_blank',
        );
      }
    },
    [],
  );

  // Multi-window controls: live count of open app windows (Electron only).
  useEffect(() => {
    const api = window.grafcetDesktop;
    if (!api) return;
    api
      .windowCount?.()
      .then((n) => setWindowCount(n))
      .catch(() => {});
    api.onWindowCount?.((n) => setWindowCount(n));
  }, []);

  const closeThisWindow = useCallback(() => {
    void window.grafcetDesktop?.closeWindow?.();
  }, []);

  const closeOtherWindowsNow = useCallback(async () => {
    setConfirmCloseOthers(false);
    await window.grafcetDesktop?.closeOtherWindows?.();
  }, []);

  const switchTab = useCallback(
    async (rec: DiagramRecord) => {
      if (rec.id === currentId) return;
      await saveNow(false);
      openRecord(rec);
    },
    [currentId, openRecord, saveNow],
  );

  const closeTab = useCallback(
    async (id: string) => {
      const idx = openTabIds.indexOf(id);
      const next = openTabIds.filter((t) => t !== id);
      if (!next.length) return;
      setOpenTabIds(next);
      if (id === currentId) {
        const neighborId = next[Math.min(Math.max(idx, 0), next.length - 1)];
        const rec = records.find((r) => r.id === neighborId);
        if (rec) {
          await saveNow(false);
          openRecord(rec);
        }
      }
    },
    [currentId, openRecord, openTabIds, records, saveNow],
  );

  const applyFindReplace = useCallback(
    (search: string, replace: string): number => {
      if (lockedRef.current) return 0;
      if (!search) return 0;
      const matches = nodesRef.current.filter(
        (n) =>
          String(n.data?.label || '').includes(search) ||
          String(n.data?.comment || '').includes(search),
      );
      if (!matches.length) return 0;
      pushHistory();
      setNodes(
        nodesRef.current.map((n) => {
          const label = String(n.data?.label || '');
          const comment = String(n.data?.comment || '');
          if (!label.includes(search) && !comment.includes(search)) return n;
          return {
            ...n,
            data: {
              ...n.data,
              label: label.split(search).join(replace),
              comment: comment.split(search).join(replace),
            },
          };
        }),
      );
      return matches.length;
    },
    [pushHistory, setNodes],
  );

  const renumberSteps = useCallback(() => {
    if (lockedRef.current) return;
    const steps = nodesRef.current
      .filter((n) => n.type === 'step' || n.type === 'initialStep')
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    if (!steps.length) return;
    pushHistory();
    const labels = new Map(steps.map((n, i) => [n.id, String(i * 10)]));
    setNodes(
      nodesRef.current.map((n) =>
        labels.has(n.id) ? { ...n, data: { ...n.data, label: labels.get(n.id) } } : n,
      ),
    );
  }, [pushHistory, setNodes]);

  const runBatchExport = useCallback(
    async (s: ExportSettings) => {
      setBatchOpen(false);
      const targets = records.filter(
        (r) => folderFilter === null || (r.folder || '') === folderFilter,
      );
      if (!targets.length) return;
      const items = targets.map((rec) => ({
        rec,
        file: rec.id === currentId ? currentFile : rec.file,
      }));
      const outName = (it: (typeof items)[number]) =>
        `${it.rec.folder ? `${slugify(it.rec.folder)}-` : ''}${baseName(it.file)}.${exportExt(s.format)}`;
      try {
        const api = window.grafcetDesktop;
        if (api?.writeBinaryFile) {
          const dir = await api.chooseDirectory();
          if (!dir) return;
          for (const it of items) {
            const blob = await exportToBlob(it.file, s);
            await api.writeBinaryFile(
              `${dir}\\${outName(it)}`,
              new Uint8Array(await blob.arrayBuffer()),
            );
          }
        } else if (repoRef.current.kind === 'folder' && window.showDirectoryPicker) {
          const dirH: any = await window.showDirectoryPicker();
          for (const it of items) {
            const blob = await exportToBlob(it.file, s);
            const fh = await dirH.getFileHandle(outName(it), { create: true });
            const w = await fh.createWritable();
            await w.write(blob);
            await w.close();
          }
        } else {
          for (const it of items) {
            downloadBlob(await exportToBlob(it.file, s), outName(it));
            await new Promise((r) => setTimeout(r, 350));
          }
        }
        showSaveToast('ok', `${items.length} — ${tr('saveOk')}`);
      } catch (e) {
        console.error(e);
        showSaveToast('err', tr('saveFailed'));
      }
    },
    [currentFile, currentId, folderFilter, records, showSaveToast, tr],
  );

  const chooseFolder = useCallback(async () => {
    if (window.grafcetDesktop) {
      const dir = await window.grafcetDesktop.chooseDirectory();
      if (dir) {
        storage.setElectronDir(dir);
        const repo = new ElectronRepository(dir);
        repoRef.current = repo;
        setRepoKind('electron');
        setStorageLabel(repo.folderName || dir);
        await refreshRecords();
        void saveNow(false); // write current diagram into the newly chosen folder
      }
      return;
    }
    if (window.showDirectoryPicker) {
      try {
        const handle = await window.showDirectoryPicker();
        const repo = new FolderRepository(handle);
        repoRef.current = repo;
        setRepoKind('folder');
        setStorageLabel(handle.name);
        // re-save current diagram into the chosen folder
        const list = await repo.list();
        setRecords(list);
        void saveNow(false);
      } catch {}
    }
  }, [refreshRecords, saveNow]);

  // drag & drop .grafcetio files onto the window
  useEffect(() => {
    const onDrag = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (f && f.name.toLowerCase().endsWith('.grafcetio')) void importFile(f);
    };
    window.addEventListener('dragover', onDrag);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDrag);
      window.removeEventListener('drop', onDrop);
    };
  }, [importFile]);

  // ---- tidy ---------------------------------------------------------------------
  const runTidy = useCallback(async () => {
    if (lockedRef.current) return;
    try {
      const prev =
        records.find((r) => r.id === currentId) ||
        ({ id: currentId, title, file: currentFile, updatedAt: new Date().toISOString(), tags, folder: currentFolder, path: currentPath } as DiagramRecord);
      await repoRef.current.addHistory(prev, currentFile);
    } catch {}
    pushHistory();
    const laid = layoutDiagram(currentFile);
    const { nodes: n, edges: e } = rfFromFile(laid);
    setNodes(n.map((x) => ({ ...x, selected: selectedIds.includes(x.id) })));
    setEdges(e);
  }, [currentFile, currentFolder, currentId, currentPath, pushHistory, records, selectedIds, setEdges, setNodes, tags, title]);

  const selectEdgeById = useCallback(
    (edgeId: string) => {
      setSelectedEdgeId(edgeId);
      setEdges(edgesRef.current.map((e) => ({ ...e, selected: e.id === edgeId })));
    },
    [setEdges],
  );

  const centerNode = useCallback(
    (id: string) => {
      const n = nodesRef.current.find((x) => x.id === id);
      if (!n) return;
      const s = nodeSize(n as any);
      rf.setCenter(n.position.x + s.w / 2, n.position.y + s.h / 2, {
        zoom: Math.max(rf.getZoom(), 0.9),
        duration: 400,
      });
    },
    [rf],
  );

  const locateIssue = useCallback(
    (nodeId: string, openConn = false) => {
      if (openConn) setConnSignal((v) => v + 1);
      const n = nodesRef.current.find((x) => x.id === nodeId);
      setNodes(nodesRef.current.map((x) => ({ ...x, selected: x.id === nodeId })));
      setSelectedIds([nodeId]);
      if (n) {
        setTimeout(() => rf.setCenter(n.position.x + 100, n.position.y + 60, { zoom: Math.max(rf.getZoom(), 0.9), duration: 400 }), 30);
      }
    },
    [rf, setNodes],
  );

  const addInitialStep = useCallback(() => {
    if (lockedRef.current) return;
    pushHistory();
    const node = makeRFNode('initialStep', { x: 400, y: 100 });
    node.data = { ...node.data, label: '0' };
    setNodes([...nodesRef.current.map((n) => ({ ...n, selected: false })), node]);
    setSelectedIds([node.id]);
  }, [makeRFNode, pushHistory, setNodes]);

  const quickFixLabel = (iss: Issue): string | null => {
    if (iss.code === 'noInitial') return `＋ ${tr('step')}`;
    if (iss.code === 'missingBelow') return lang === 'es' ? 'Sumidero' : 'Sink';
    if (iss.code === 'missingAbove') return lang === 'es' ? 'Fuente' : 'Source';
    return null;
  };

  const quickFix = (iss: Issue) => {
    if (iss.code === 'noInitial') addInitialStep();
    else if (iss.code === 'missingBelow') patchNode(iss.nodeId, {}, 'pitTransition');
    else if (iss.code === 'missingAbove') patchNode(iss.nodeId, {}, 'startTransition');
  };

  const renderIssueRow = (iss: Issue, i: number) => (
    <li
      key={`${iss.nodeId}-${iss.code}-${i}`}
      className={iss.level === 'warning' ? 'warning' : undefined}
      onClick={() => locateIssue(iss.nodeId, true)}
    >
      <span>
        <strong>{tr(iss.code as keyof typeof import('./domain/i18n').dict.es)}</strong>
        <small>{issueText(lang, iss, tr)}</small>
      </span>
      {quickFixLabel(iss) && (
        <button
          type="button"
          className="btn small"
          onClick={(e) => {
            e.stopPropagation();
            quickFix(iss);
          }}
        >
          {quickFixLabel(iss)}
        </button>
      )}
      <button
        type="button"
        className="btn small"
        onClick={(e) => {
          e.stopPropagation();
          locateIssue(iss.nodeId);
        }}
      >
        ◎ {tr('locate')}
      </button>
    </li>
  );

  const editorNode = useMemo(
    () =>
      selectedIds.length === 1 && selectedIds[0] !== editorClosedId
        ? nodes.find((n) => n.id === selectedIds[0])
        : undefined,
    [nodes, selectedIds, editorClosedId],
  );

  // Closing the NodeEditor only hides the panel (selection/presets stay);
  // clearing the selection re-arms it for the next click.
  useEffect(() => {
    if (selectedIds.length === 0) setEditorClosedId(null);
  }, [selectedIds]);

  const selectedFile = useMemo(() => {
    if (!selectedIds.length) return null;
    const idset = new Set(selectedIds);
    const nodes = currentFile.nodes.filter((n) => idset.has(n.id));
    if (!nodes.length) return null;
    const edges = currentFile.edges.filter((e) => idset.has(e.source) && idset.has(e.target));
    return { ...currentFile, nodes, edges };
  }, [currentFile, selectedIds]);

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) : undefined),
    [edges, selectedEdgeId],
  );

  void historyTick; // re-render on history changes (undo/redo button states)

  return (
    <div className="app" data-theme={resolvedDark ? 'dark' : 'light'}>
      <header className="app-header">
        <button type="button" className="brand" onClick={() => openLibrary()} title={tr('library')}>
          GrafcetMaker
        </button>
        <input
          ref={titleInputRef}
          className="title-input"
          value={titleDraft}
          aria-label={tr('tbTitle')}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setTitleDraft(title);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span className={`save-status ${saveStatus}`}>
          <i /> <span className="save-text">{saveStatus === 'saving' ? tr('saving') : saveStatus === 'saved' ? tr('saved') : tr('unsaved')}</span>
        </span>
        <input
          className="tags-input"
          value={tagsText}
          placeholder={`${tr('tags')}…`}
          aria-label={tr('tags')}
          onChange={(e) => setTagsText(e.target.value)}
        />
        <span style={{ flex: 1 }} />
        <button type="button" className="btn hide-narrow" onClick={() => openLibrary()}>
          ◈ <span className="btn-text">{tr('library')}</span>
        </button>
        <button type="button" className="btn hide-narrow" onClick={() => void chooseFolder()}>
          ⇪ <span className="btn-text">{tr('folder')}</span>
        </button>
        <button type="button" className="btn hide-narrow" onClick={handleNew}>
          ＋ <span className="btn-text">{tr('new')}</span>
        </button>
        <button type="button" className="btn" onClick={() => void saveNow(true)} title="Ctrl+S">
          💾 <span className="btn-text">{tr('save')}</span>
        </button>
        <button type="button" className="btn" onClick={() => setSaveAsOpen(true)} title="Ctrl+Shift+S">
          💾+ <span className="btn-text">{tr('saveAs')}</span>
        </button>
        <button
          type="button"
          className="btn sim-enter-btn"
          onClick={() => enterSimulation()}
          disabled={simMode}
          title={tr('simulate')}
        >
          ▶ <span className="btn-text">{tr('simulate')}</span>
        </button>
        <button type="button" className="btn primary" onClick={() => setExportOpen(true)}>
          ⭳ <span className="btn-text">{tr('export')}</span>
        </button>
        <button
          type="button"
          className="icon-btn io-dock-btn"
          title={`${tr('symbols')} (Ctrl+Space)`}
          aria-pressed={symbolsDockOpen}
          style={symbolsDockOpen ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
          onClick={() => setSymbolsDockOpen((v) => !v)}
        >
          I/O
        </button>
        <button
          type="button"
          className="icon-btn"
          title={tr('language')}
          onClick={() => setLang(lang === 'es' ? 'en' : 'es')}
        >
          {lang === 'es' ? 'ES' : 'EN'}
        </button>
        <button
          type="button"
          className="icon-btn"
          title={`${tr('theme')}: ${themePref}`}
          onClick={() => setThemePref(themePref === 'light' ? 'dark' : themePref === 'dark' ? 'system' : 'light')}
        >
          {resolvedDark ? '🌙' : '☀️'}
        </button>
        <button type="button" className="icon-btn" title={tr('shortcuts')} onClick={() => setShortcutsOpen(true)}>
          ?
        </button>
        <button
          type="button"
          className="icon-btn header-overflow-btn"
          title="⋯"
          aria-label="⋯"
          onClick={() => setOverflowOpen((v) => !v)}
        >
          ⋯
        </button>
        {overflowOpen && (
          <div className="overflow-menu">
            <button type="button" onClick={() => { setOverflowOpen(false); openLibrary(); }}>
              ◈ {tr('library')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); void chooseFolder(); }}>
              ⇪ {tr('folder')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); handleNew(); }}>
              ＋ {tr('new')}
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowOpen(false);
                const rec = records.find((r) => r.id === currentId);
                if (rec) void openHistory(rec);
              }}
            >
              🕘 {tr('history')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); setSymbolsOpen(true); }}>
              <strong>I/O</strong> {tr('symbols')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); setFindOpen(true); }}>
              🔎 {tr('findReplace')}
            </button>
            <button
              type="button"
              onClick={() => {
                setOverflowOpen(false);
                const rec = records.find((r) => r.id === currentId);
                if (rec) void openInNewWindow(rec);
              }}
            >
              ❐ {tr('newWindow')}
            </button>
            {window.grafcetDesktop && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    closeThisWindow();
                  }}
                >
                  ✕ {tr('closeWindow')}
                </button>
                <button
                  type="button"
                  disabled={windowCount < 2}
                  onClick={() => {
                    setOverflowOpen(false);
                    setConfirmCloseOthers(true);
                  }}
                >
                  ⊠ {tr('closeOtherWindows')}
                </button>
              </>
            )}
            <button type="button" onClick={() => { setOverflowOpen(false); setBatchOpen(true); }}>
              ⭳ {tr('batchExport')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); setLang(lang === 'es' ? 'en' : 'es'); }}>
              🌐 {tr('language')}: {lang === 'es' ? 'ES' : 'EN'}
            </button>
            <button
              type="button"
              onClick={() => { setOverflowOpen(false); setThemePref(themePref === 'light' ? 'dark' : themePref === 'dark' ? 'system' : 'light'); }}
            >
              {resolvedDark ? '🌙' : '☀️'} {tr('theme')}
            </button>
            <button type="button" onClick={() => { setOverflowOpen(false); setShortcutsOpen(true); }}>
              ? {tr('shortcuts')}
            </button>
          </div>
        )}
      </header>

      {openTabIds.length > 0 && (
        <div className="tabs-bar">
          {openTabIds.map((id) => {
            const rec = records.find((r) => r.id === id);
            if (!rec) return null;
            return (
              <div
                key={id}
                className={`tab-chip ${id === currentId ? 'active' : ''}`}
                title={rec.title}
                onClick={() => void switchTab(rec)}
              >
                <span className="tab-title">{rec.title}</span>
                <button
                  type="button"
                  className="tab-close"
                  title={tr('newWindow')}
                  aria-label={tr('newWindow')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void openInNewWindow(rec);
                  }}
                >
                  ❐
                </button>
                {openTabIds.length > 1 && (
                  <button
                    type="button"
                    className="tab-close"
                    aria-label={tr('close')}
                    onClick={(e) => {
                      e.stopPropagation();
                      void closeTab(id);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button type="button" className="tab-new" title={tr('library')} onClick={() => openLibrary()}>
            ＋
          </button>
          {window.grafcetDesktop && (
            <div className="window-actions">
              <button
                type="button"
                className="tab-new"
                title={tr('newWindow')}
                aria-label={tr('newWindow')}
                onClick={() => {
                  const rec = records.find((r) => r.id === currentId);
                  if (rec) void openInNewWindow(rec);
                }}
              >
                ❐
              </button>
              <button
                type="button"
                className="tab-new danger-hover"
                title={tr('closeWindow')}
                aria-label={tr('closeWindow')}
                onClick={closeThisWindow}
              >
                ✕
              </button>
              <button
                type="button"
                className="tab-new danger-hover"
                title={tr('closeOtherWindows')}
                aria-label={tr('closeOtherWindows')}
                disabled={windowCount < 2}
                onClick={() => setConfirmCloseOthers(true)}
              >
                ⊠
              </button>
            </div>
          )}
        </div>
      )}

      {saveConflict && (
        <div className="conflict-banner" role="alert">
          <span>⚠ {tr('fileConflict')}</span>
          <button type="button" className="btn small" onClick={() => void reloadFromDisk()}>
            {tr('reloadDisk')}
          </button>
          <button type="button" className="btn small primary" onClick={() => void keepMineChanges()}>
            {tr('keepMine')}
          </button>
          <button type="button" className="btn small" onClick={() => setSaveAsOpen(true)}>
            {tr('saveAs')}
          </button>
        </div>
      )}

      <div
        className="canvas-wrap"
        ref={wrapRef}
        onClickCapture={(e) => {
          if (Date.now() - areaSelectAtRef.current < 350) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onMouseMove={(e) => {
          mouseRef.current = { x: e.clientX, y: e.clientY };
          if (!mouseRafRef.current) {
            mouseRafRef.current = window.requestAnimationFrame(() => {
              mouseRafRef.current = 0;
              setMouseFlow(rf.screenToFlowPosition(mouseRef.current));
            });
          }
        }}
        onMouseLeave={() => setMouseFlow(null)}
        onPointerDownCapture={(e) => {
          // Ctrl+drag on empty canvas = rubber-band multi-selection (grafcet.io style).
          if (!e.ctrlKey || e.pointerType !== 'mouse' || e.button !== 0) return;
          const t = e.target as HTMLElement;
          // Ctrl+drag starts a rubber-band anywhere on the canvas (even over
          // nodes/edges, like grafcet.io) — only real UI surfaces are excluded.
          if (
            t.closest('button') ||
            t.closest('input') ||
            t.closest('select') ||
            t.closest('textarea') ||
            t.closest('.react-flow__minimap') ||
            t.closest('.palette') ||
            t.closest('.node-editor')
          ) return;
          e.preventDefault();
          e.stopPropagation();
          const rect0 = wrapRef.current?.getBoundingClientRect();
          if (!rect0) return;
          const sx = e.clientX - rect0.left;
          const sy = e.clientY - rect0.top;
          const startFlow = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          setSelRect({ x1: sx, y1: sy, x2: sx, y2: sy });
          const move = (ev: PointerEvent) =>
            setSelRect({ x1: sx, y1: sy, x2: ev.clientX - rect0.left, y2: ev.clientY - rect0.top });
          const up = (ev: PointerEvent) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            const endFlow = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
            const minX = Math.min(startFlow.x, endFlow.x);
            const maxX = Math.max(startFlow.x, endFlow.x);
            const minY = Math.min(startFlow.y, endFlow.y);
            const maxY = Math.max(startFlow.y, endFlow.y);
            const ids = nodesRef.current
              .filter((n) => {
                const s = nodeSize(n as any);
                return n.position.x < maxX && n.position.x + s.w > minX && n.position.y < maxY && n.position.y + s.h > minY;
              })
              .map((n) => n.id);
            setNodes(nodesRef.current.map((n) => ({ ...n, selected: ids.includes(n.id) })));
            setSelectedIds(ids);
            setSelRect(null);
            // The browser fires a click right after pointerup; swallow it so
            // React Flow's pane-click deselect doesn't wipe this selection.
            areaSelectAtRef.current = Date.now();
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edgesForRender}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onBeforeDelete={onBeforeDelete}
          onNodeDragStart={() => pushHistory()}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={() => setGuides({ x: null, y: null })}
          onMoveEnd={() => setZoomPct(Math.round(rf.getZoom() * 100))}
          onSelectionChange={onSelectionChange}
          minZoom={0.05}
          maxZoom={4}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={defaultEdgeOptions}
          snapToGrid
          snapGrid={[10, 10]}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          colorMode={resolvedDark ? 'dark' : 'light'}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          elementsSelectable
          edgesFocusable={!locked}
          deleteKeyCode={[]}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} />
          {showMinimap && (
            <MiniMap
              pannable
              zoomable
              nodeColor={(n: any) => {
                const t = String(n.type || '');
                if (t === 'transition' || t === 'startTransition' || t === 'pitTransition') return '#f59e0b';
                if (t === 'action') return '#16a34a';
                if (t.includes('Split') || t.includes('Join')) return '#9333ea';
                if (t === 'step' || t === 'initialStep') return '#2563eb';
                return '#9ca3af';
              }}
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                marginBottom: 86,
                marginRight: 4,
              }}
            />
          )}
        </ReactFlow>

        <div
          className={`save-indicator ${saveStatus}`}
          role="status"
          aria-live="polite"
          style={{ left: symbolsDockOpen ? symbolsDockW + 12 : 12 }}
        >
          <span className="save-indicator-dot" />
          <span>
            {saveStatus === 'saving'
              ? tr('saving')
              : saveStatus === 'unsaved'
                ? tr('unsaved')
                : `${tr('lastSave')}: ${
                    lastSavedAt
                      ? new Date(lastSavedAt).toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB', {
                          dateStyle: 'short',
                          timeStyle: 'medium',
                        })
                      : '—'
                  }`}
          </span>
        </div>
        {saveToast && (
          <div className={`save-toast ${saveToast.kind}`} role="status" aria-live="polite">
            {saveToast.kind === 'ok' ? '✓' : '⚠'} {saveToast.text}
          </div>
        )}

        {selRect && (
          <div
            className="sel-rect"
            style={{
              left: Math.min(selRect.x1, selRect.x2),
              top: Math.min(selRect.y1, selRect.y2),
              width: Math.abs(selRect.x2 - selRect.x1),
              height: Math.abs(selRect.y2 - selRect.y1),
            }}
          />
        )}
        {guides.x !== null &&
          (() => {
            const rect = wrapRef.current?.getBoundingClientRect();
            const left = rf.flowToScreenPosition({ x: guides.x, y: 0 }).x - (rect?.left || 0);
            return <div className="snap-guide-v" style={{ left }} />;
          })()}
        {guides.y !== null &&
          (() => {
            const rect = wrapRef.current?.getBoundingClientRect();
            const top = rf.flowToScreenPosition({ x: 0, y: guides.y }).y - (rect?.top || 0);
            return <div className="snap-guide-h" style={{ top }} />;
          })()}
        {selectedIds.length >= 2 && (
          <div className="align-bar">
            <button type="button" title={tr('alignLeft')} onClick={() => alignSelected('left')}>⇤</button>
            <button type="button" title={tr('alignCenterH')} onClick={() => alignSelected('centerH')}>↔</button>
            <button type="button" title={tr('alignRight')} onClick={() => alignSelected('right')}>⇥</button>
            <button type="button" title={tr('alignTop')} onClick={() => alignSelected('top')}>⇑</button>
            <button type="button" title={tr('alignCenterV')} onClick={() => alignSelected('centerV')}>↕</button>
            <button type="button" title={tr('alignBottom')} onClick={() => alignSelected('bottom')}>⇓</button>
          </div>
        )}

        <div className="canvas-tools">
          <div className="tidy-anchor">
            <button
              type="button"
              className="tool-btn"
              title={tr('tidyCheck')}
              aria-label={tr('tidyCheck')}
              onClick={() => setTidyOpen((v) => !v)}
            >
              🪄{errIssues.length > 0 ? (
                <span className="badge">{errIssues.length}</span>
              ) : warnIssues.length > 0 ? (
                <span className="badge warn">{warnIssues.length}</span>
              ) : null}
            </button>
            {tidyOpen && (
              <div className="tidy-popover">
                <div className="tidy-head">
                  <strong>{tr('tidyCheck')}</strong>
                  <button type="button" className="icon-btn" onClick={() => setTidyOpen(false)} aria-label={tr('close')}>
                    ✕
                  </button>
                </div>
                <button type="button" className="btn primary block" onClick={() => void runTidy()}>
                  🪄 {tr('tidy')}
                </button>
                {issues.length === 0 ? (
                  <p className="tidy-ok">✓ {tr('noErrors')}</p>
                ) : (
                  <>
                    {errIssues.length > 0 && (
                      <>
                        <div className="issue-group-title">⛔ {tr('errors')} ({errIssues.length})</div>
                        <ul className="issue-list">{errIssues.map(renderIssueRow)}</ul>
                      </>
                    )}
                    {warnIssues.length > 0 && (
                      <>
                        <div className="issue-group-title">⚠ {tr('warnings')} ({warnIssues.length})</div>
                        <ul className="issue-list">{warnIssues.map(renderIssueRow)}</ul>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <button type="button" className="tool-btn" title={tr('undo')} aria-label={tr('undo')} disabled={!pastRef.current.length} onClick={undo}>
            ↩
          </button>
          <button type="button" className="tool-btn" title={tr('redo')} aria-label={tr('redo')} disabled={!futureRef.current.length} onClick={redo}>
            ↪
          </button>
          <button type="button" className="tool-btn" title={tr('fitView')} aria-label={tr('fitView')} onClick={() => rf.fitView({ padding: 0.2, duration: 300 })}>
            ⤢
          </button>
          <button type="button" className="tool-btn" title="−" aria-label="−" onClick={() => rf.zoomOut({ duration: 180 })}>
            −
          </button>
          <button
            type="button"
            className="tool-btn"
            title="100%"
            aria-label="100%"
            style={{ fontSize: 12.5, fontWeight: 700 }}
            onClick={() => rf.setViewport({ ...rf.getViewport(), zoom: 1 }, { duration: 180 })}
          >
            {zoomPct}%
          </button>
          <button type="button" className="tool-btn" title="＋" aria-label="＋" onClick={() => rf.zoomIn({ duration: 180 })}>
            ＋
          </button>
          <button
            type="button"
            className="tool-btn"
            title={tr('minimap')}
            aria-label={tr('minimap')}
            style={showMinimap ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
            onClick={() => setShowMinimap((v) => !v)}
          >
            🗺
          </button>
          <button
            type="button"
            className="tool-btn"
            title={locked ? tr('unlockPositions') : tr('lockPositions')}
            aria-label={locked ? tr('unlockPositions') : tr('lockPositions')}
            style={locked ? { borderColor: 'var(--danger)', color: 'var(--danger)' } : undefined}
            onClick={() => setLocked((v) => !v)}
          >
            {locked ? '🔒' : '🔓'}
          </button>
        </div>

        {nodes.length <= 2 && <div className="empty-hint">{tr('emptyHint')}</div>}

        {symbolsDockOpen && (
          <aside
            className="symbols-dock"
            style={{ width: symbolsDockW }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <SymbolsDialog
              docked
              symbols={symbols}
              diagramTitle={title}
              lang={lang}
              tr={tr}
              onChange={persistSymbols}
              onExportSymbols={(v, f) => void exportSymbolsCsv(v, f)}
              onClose={() => setSymbolsDockOpen(false)}
              simulating={simMode}
              liveInputs={simLiveInputs}
              liveInputMeta={simInputMeta}
              onSetLiveInput={(n, v) => setSimInput(n, v)}
              onPulseLiveInput={(n, down) => setSimInput(n, down ? 1 : 0)}
              detectedEntries={detectedSymbols}
            />
            <div
              className="dock-resize"
              role="separator"
              aria-label={tr('width')}
              onPointerDown={(e) => {
                e.preventDefault();
                const startX = e.clientX;
                dockDragW.current = symbolsDockW;
                const move = (ev: PointerEvent) =>
                  setSymbolsDockW(Math.max(240, Math.min(640, dockDragW.current + (ev.clientX - startX))));
                const up = () => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
              }}
            />
          </aside>
        )}

        <button
          type="button"
          className="palette-toggle"
          title={paletteOpen ? tr('close') : tr('step')}
          onClick={() => setPaletteOpen((v) => !v)}
        >
          {paletteOpen ? '－' : '＋'}
        </button>
        {paletteOpen && (
          <div className="palette">
            {PALETTE.map((it) => (
              <button
                key={it.type}
                type="button"
                className="palette-btn"
                title={`${tr(it.labelKey)} (Alt+${ALT_SPAWN.indexOf(it.type) + 1 || '·'})`}
                onClick={() => {
                  if (Date.now() - suppressClickRef.current < 350) return;
                  addNode(it.type);
                }}
                onPointerDown={(e) => startPaletteDrag(e, it.type)}
              >
                <span className="palette-icon">{it.icon}</span>
                <span className="palette-label">{tr(it.labelKey)}</span>
              </button>
            ))}
          </div>
        )}

        {editorNode && (
          <NodeEditor
            key={editorNode.id}
            node={editorNode}
            allNodes={nodes}
            edges={edges}
            symbols={symbols}
            nodeIssues={issues.filter((i) => i.nodeId === editorNode.id)}
            lang={lang}
            tr={tr}
            onPatch={patchNode}
            onDelete={deleteNode}
            onCreateNext={createNext}
            onSelectEdge={selectEdgeById}
            onCenterNode={centerNode}
            onOpenPicker={(id) => setPickerNodeId(id)}
            connSignal={connSignal}
            onClose={() => setEditorClosedId(editorNode.id)}
          />
        )}

        {selectedEdge && !editorNode && (
          <EdgeEditor
            key={selectedEdge.id}
            edge={selectedEdge}
            nodes={nodes}
            tr={tr}
            onPatch={patchEdge}
            onDelete={deleteEdge}
            onInsert={(edgeId) => openInsertChooser(edgeId)}
            onClose={() => setSelectedEdgeId(null)}
          />
        )}
      </div>

      {libraryOpen && (
        <LibraryDialog
          records={records}
          currentId={currentId}
          lang={lang}
          tr={tr}
          storageLabel={storageLabel || tr('localStorage')}
          folders={folders}
          folderFilter={folderFilter}
          onFolderFilter={setFolderFilter}
          onOpen={openRecordAndClose}
          onNew={handleNew}
          onDelete={(id) => void deleteRecord(id)}
          onDuplicate={(rec) => void duplicateRecord(rec)}
          onRename={(id, t2) => void renameRecord(id, t2)}
          onTogglePin={(rec) => void togglePin(rec)}
          onOpenHistory={(rec) => void openHistory(rec)}
          onOpenSymbols={() => setSymbolsOpen(true)}
          onBatchExport={() => setBatchOpen(true)}
          trashEntries={trashEntries}
          onRestoreTrash={(e) => void restoreTrashEntry(e)}
          onPurgeTrash={(e) => void purgeTrashEntry(e)}
          onBackup={() => void handleBackup()}
          onImportFile={(f) => void importFile(f)}
          onChooseFolder={() => void chooseFolder()}
          onClose={() => setLibraryOpen(false)}
        />
      )}

      {batchOpen && (
        <BatchExportDialog
          count={records.filter((r) => folderFilter === null || (r.folder || '') === folderFilter).length}
          lang={lang}
          tr={tr}
          onRun={(s) => void runBatchExport(s)}
          onClose={() => setBatchOpen(false)}
        />
      )}

      {findOpen && (
        <FindReplaceDialog
          nodes={nodes}
          lang={lang}
          tr={tr}
          onApply={applyFindReplace}
          onRenumber={renumberSteps}
          onClose={() => setFindOpen(false)}
        />
      )}

      {saveAsOpen && (
        <SaveAsDialog
          initialTitle={title}
          folders={folders}
          currentFolder={currentFolder}
          canPickFile={!!window.grafcetDesktop?.chooseSavePath}
          tr={tr}
          lang={lang}
          onConfirm={(t, f) => void doSaveAs(t, f)}
          onConfirmPath={(path) =>
            void doSaveAs(
              path.split(/[\\/]/).pop()?.replace(/\.grafcetio$/i, '') || title,
              currentFolder,
              path,
            )
          }
          onPickFile={async () => {
            const dir = storage.getElectronDir();
            const def = dir
              ? `${dir.replace(/[\\/]+$/, '')}/${currentFolder ? `${currentFolder}/` : ''}${slugify(title)}.grafcetio`
              : undefined;
            return window.grafcetDesktop!.chooseSavePath(def);
          }}
          onClose={() => setSaveAsOpen(false)}
        />
      )}

      {symbolsOpen && (
        <SymbolsDialog
          symbols={symbols}
          diagramTitle={title}
          lang={lang}
          tr={tr}
          onChange={persistSymbols}
          onExportSymbols={(v, f) => void exportSymbolsCsv(v, f)}
          onClose={() => setSymbolsOpen(false)}
          simulating={simMode}
          liveInputs={simLiveInputs}
          liveInputMeta={simMode ? simInputMeta : detectedInputMeta}
          onSetLiveInput={(n, v) => setSimInput(n, v)}
          onPulseLiveInput={(n, down) => setSimInput(n, down ? 1 : 0)}
          detectedEntries={detectedSymbols}
        />
      )}

      {pickerNodeId && (
        <SymbolsPicker
          symbols={symbols}
          nodeType={nodes.find((n) => n.id === pickerNodeId)?.type || 'step'}
          lang={lang}
          tr={tr}
          onPick={applySymbol}
          onClose={() => setPickerNodeId(null)}
        />
      )}

      {historyState && (
        <HistoryDialog
          title={historyState.rec.title}
          entries={historyState.entries}
          lang={lang}
          tr={tr}
          onRestore={(entry) => void restoreHistory(entry)}
          onClose={() => setHistoryState(null)}
        />
      )}

      {exportOpen && (
        <ExportDialog
          file={currentFile}
          selectionFile={selectedFile}
          selectionCount={selectedIds.length}
          lang={lang}
          tr={tr}
          onClose={() => setExportOpen(false)}
          onSettingsChange={(s) => setExportSettings(s)}
        />
      )}

      {shortcutsOpen && (
        <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setShortcutsOpen(false)}>
          <div className="dialog shortcuts-dialog">
            <div className="dialog-head">
              <h2>{tr('shortcutsTitle')}</h2>
              <span style={{ flex: 1 }} />
              <button type="button" className="icon-btn" onClick={() => setShortcutsOpen(false)} aria-label={tr('close')}>
                ✕
              </button>
            </div>
            <table className="shortcut-table">
              <tbody>
                <tr><td>Ctrl+Z / Ctrl+Y</td><td>{tr('undo')} / {tr('redo')}</td></tr>
                <tr><td>Ctrl+C · Ctrl+X · Ctrl+V</td><td>{tr('copyPaste')}</td></tr>
                <tr><td>Ctrl+A</td><td>{tr('selectAll')}</td></tr>
                <tr><td>Supr / ⌫</td><td>{tr('deleteSel')}</td></tr>
                <tr><td>Alt+1…9</td><td>{tr('spawnKeys')}</td></tr>
                <tr><td>Ctrl+E</td><td>{tr('exportShortcut')}</td></tr>
                <tr><td>Ctrl+H</td><td>{tr('findReplace')}</td></tr>
                <tr><td>Ctrl+Shift+S</td><td>{tr('saveAs')}</td></tr>
                <tr><td>Ctrl+Espacio</td><td>{tr('symbols')}</td></tr>
                <tr><td>Ctrl+S</td><td>{tr('save')}</td></tr>
                <tr><td>Ctrl+0</td><td>{tr('fitView')}</td></tr>
                <tr><td>F1</td><td>{tr('shortcuts')}</td></tr>
                <tr><td>Esc</td><td>{tr('closeDialog')}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {confirmNew && (
        <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setConfirmNew(false)}>
          <div className="dialog confirm-dialog">
            <p>⚠ {tr('confirmNewUnsaved')}</p>
            <div className="confirm-actions">
              <button type="button" className="btn" onClick={() => setConfirmNew(false)}>
                {tr('cancel')}
              </button>
              <button type="button" className="btn primary" onClick={() => void createNewDiagram()}>
                {tr('yes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmCloseOthers && (
        <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setConfirmCloseOthers(false)}>
          <div className="dialog confirm-dialog">
            <p>⚠ {tr('confirmCloseOthers')}</p>
            <div className="confirm-actions">
              <button type="button" className="btn" onClick={() => setConfirmCloseOthers(false)}>
                {tr('cancel')}
              </button>
              <button type="button" className="btn primary" onClick={() => void closeOtherWindowsNow()}>
                {tr('closeOtherWindows')}
              </button>
            </div>
          </div>
        </div>
      )}

      {insertChooser && (() => {
        const ce = edges.find((e) => e.id === insertChooser.edgeId);
        const cs = ce ? nodes.find((n) => n.id === ce.source) : undefined;
        const ct = ce ? nodes.find((n) => n.id === ce.target) : undefined;
        if (!ce || !cs || !ct) return null;
        const typeLabel = (t: string) => (t === 'step' ? tr('step') : t === 'transition' ? tr('transition') : tr('action'));
        return (
          <div
            className="dialog-backdrop"
            style={{ background: 'transparent' }}
            onPointerDown={(e) => e.target === e.currentTarget && setInsertChooser(null)}
          >
            <div
              className="dialog insert-chooser"
              style={{ position: 'fixed', left: insertChooser.x, top: insertChooser.y, margin: 0 }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <p className="muted" style={{ margin: '2px 4px 6px' }}>
                {tr('insertElements')}
              </p>
              {insertionOptions(cs.type, ct.type).map((chain) => (
                <button
                  key={chain.join('+')}
                  type="button"
                  className="btn small block"
                  onClick={() => {
                    const id2 = insertChooser.edgeId;
                    setInsertChooser(null);
                    insertOnEdge(id2, chain);
                  }}
                >
                  ＋ {chain.map(typeLabel).join(' + ')}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {presetChooser && (() => {
        const ps = nodes.find((n) => n.id === presetChooser.nodeId);
        const pe = edges.find((e) => e.id === presetChooser.edgeId);
        const pt = pe ? nodes.find((n) => n.id === pe.target) : undefined;
        if (!ps || !pe || !pt) return null;
        const typeLabel = (t: string) =>
          t === 'step'
            ? tr('step')
            : t === 'transition'
              ? tr('transition')
              : t === 'action'
                ? tr('action')
                : t === 'andSplit' || t === 'and'
                  ? 'AND'
                  : t === 'orSplit' || t === 'or'
                    ? 'OR'
                    : t === 'loopNode' || t === 'loop'
                      ? tr('feedback')
                      : t;
        const chainLbl = insertionChain(ps.type, pt.type).map(typeLabel).join(' + ');
        return (
          <div
            className="dialog-backdrop"
            style={{ background: 'transparent' }}
            onPointerDown={(e) => e.target === e.currentTarget && setPresetChooser(null)}
          >
            <div
              className="dialog insert-chooser"
              style={{ position: 'fixed', left: presetChooser.x, top: presetChooser.y, margin: 0 }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <p className="muted" style={{ margin: '2px 4px 6px' }}>
                {tr('insertElements')}
              </p>
              <button
                type="button"
                className="btn small block"
                onClick={() => {
                  const eid = presetChooser.edgeId;
                  setPresetChooser(null);
                  insertOnEdge(eid);
                }}
              >
                ＋ {chainLbl} ({tr('inExistingBranch')})
              </button>
              <button
                type="button"
                className="btn small block"
                onClick={() => {
                  const nid = presetChooser.nodeId;
                  const pr = presetChooser.preset;
                  setPresetChooser(null);
                  createContinuation(nid, pr, { branch: 'new' });
                }}
              >
                ＋ {typeLabel(presetChooser.preset)} ({tr('newBranch')})
              </button>
            </div>
          </div>
        );
      })()}

      {simMode && simState && (
        <SimulationPanel
          lang={lang}
          tr={tr}
          state={simState}
          running={simRunning}
          speed={simSpeed}
          onStart={() => setSimRunning(true)}
          onStop={() => setSimRunning(false)}
          onStep={() => simTick()}
          onReset={() => simReset()}
          onExit={() => exitSimulation()}
          onSpeed={(s) => setSimSpeed(s)}
        />
      )}

      <footer className="app-statusbar">
        <span>
          {repoKind === 'local' ? tr('localStorage') : `${tr('folder')}: ${storageLabel}`} · {records.length} GRAFCETs ·{' '}
          {nodes.length} {tr('step').toLowerCase()}s
        </span>
        <span className="muted">GrafcetMaker · IEC 60848</span>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Shell />
    </ReactFlowProvider>
  );
}
