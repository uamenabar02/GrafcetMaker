import React from 'react';
import { isActionType, isStepType, isTransitionType, nodeSize } from '../domain/model';
import type { DictKey } from '../domain/i18n';

interface Props {
  edge: any;
  nodes: any[];
  tr: (k: DictKey) => string;
  onPatch: (edgeId: string, patch: Record<string, any>) => void;
  onDelete: (edgeId: string) => void;
  onClose: () => void;
  onInsert?: (edgeId: string) => void;
}

const isDiv = (t: string) => t.includes('Split') || t.includes('Join') || t === 'andNode' || t === 'orNode';
const hasHandles = (t: string) => t !== 'boxNode' && t !== 'text';

function handleOptions(node: any, side: 'source' | 'target', current?: string): string[] {
  const t = node.type as string;
  if (isStepType(t)) return ['top', 'bottom', 'right'];
  if (isTransitionType(t)) return ['top', 'bottom'];
  if (isActionType(t)) return ['left', 'right'];
  if (t === 'loopNode' || t === 'startLoop' || t === 'endLoop') return ['top', 'bottom'];
  if (isDiv(t)) {
    const w = Number(node.data?.width || nodeSize(node).w || 260);
    const prefix = side === 'source' ? 'source-' : 'handle-';
    const opts = new Set<string>();
    for (let off = 0; off <= w; off += 100) opts.add(`${prefix}${off / 10}`);
    const curNum = /(\d+)$/.exec(current || '')?.[1];
    if (curNum !== undefined) opts.add(`${prefix}${curNum}`);
    (node.data?.handleOffsets || []).forEach((o: number) => opts.add(`${prefix}${o / 10}`));
    return [...opts].sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]));
  }
  return [];
}

function defaultHandles(src: any, tgt: any): { sourceHandle: string; targetHandle: string } {
  if (isActionType(tgt.type)) return { sourceHandle: 'right', targetHandle: 'left' };
  if (isActionType(src.type)) return { sourceHandle: 'right', targetHandle: 'bottom' };
  if (isDiv(src.type) && isDiv(tgt.type)) return { sourceHandle: 'source-0', targetHandle: 'handle-0' };
  if (isDiv(src.type)) return { sourceHandle: 'source-0', targetHandle: 'top' };
  if (isDiv(tgt.type)) return { sourceHandle: 'bottom', targetHandle: 'handle-0' };
  const below = tgt.position.y >= src.position.y;
  return below
    ? { sourceHandle: 'bottom', targetHandle: 'top' }
    : { sourceHandle: 'top', targetHandle: 'bottom' };
}

const nodeLabel = (n: any) => `${n.type} ${n.data?.label ? `“${n.data.label}”` : ''}`.trim();

export default function EdgeEditor({ edge, nodes, tr, onPatch, onDelete, onClose, onInsert }: Props) {
  const candidates = nodes.filter((n) => hasHandles(n.type));
  const srcNode = nodes.find((n) => n.id === edge.source);
  const tgtNode = nodes.find((n) => n.id === edge.target);
  const bend = typeof edge.data?.bend === 'number' ? edge.data.bend : 0.5;

  const changeEndpoint = (side: 'source' | 'target', nodeId: string) => {
    const newNode = nodes.find((n) => n.id === nodeId);
    if (!newNode) return;
    const s = side === 'source' ? newNode : srcNode;
    const t = side === 'target' ? newNode : tgtNode;
    if (!s || !t) return;
    const handles = defaultHandles(s, t);
    onPatch(edge.id, {
      [side]: nodeId,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
    });
  };

  return (
    <div className="node-editor" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ne-header">
        <span className="ne-title">{tr('connection')}</span>
        <span className="ne-header-actions">
          <button type="button" className="icon-btn danger" title={tr('delete')} onClick={() => onDelete(edge.id)}>
            🗑
          </button>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </span>
      </div>
      <div className="ne-body">
        <div className="ne-row">
          <label className="ne-label" style={{ flex: 1 }}>
            {tr('edgeFrom')}
            <select
              className="ne-input"
              value={edge.source}
              onChange={(e) => changeEndpoint('source', e.target.value)}
            >
              {candidates.map((n) => (
                <option key={n.id} value={n.id}>
                  {nodeLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <label className="ne-label">
            <select
              className="ne-input ne-num"
              value={edge.sourceHandle || ''}
              onChange={(e) => onPatch(edge.id, { sourceHandle: e.target.value })}
            >
              {srcNode &&
                handleOptions(srcNode, 'source', edge.sourceHandle).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="ne-row">
          <label className="ne-label" style={{ flex: 1 }}>
            {tr('edgeTo')}
            <select
              className="ne-input"
              value={edge.target}
              onChange={(e) => changeEndpoint('target', e.target.value)}
            >
              {candidates.map((n) => (
                <option key={n.id} value={n.id}>
                  {nodeLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <label className="ne-label">
            <select
              className="ne-input ne-num"
              value={edge.targetHandle || ''}
              onChange={(e) => onPatch(edge.id, { targetHandle: e.target.value })}
            >
              {tgtNode &&
                handleOptions(tgtNode, 'target', edge.targetHandle).map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label className="ne-label">
          {tr('bend')}: {Math.round(bend * 100)}%
          <input
            type="range"
            min={-50}
            max={150}
            value={Math.round(bend * 100)}
            onChange={(e) => onPatch(edge.id, { bend: Number(e.target.value) / 100 })}
          />
        </label>
      </div>
      {onInsert && (
        <button
          type="button"
          className="btn small block"
          style={{ margin: '0 14px 10px', width: 'calc(100% - 28px)' }}
          onClick={() => onInsert(edge.id)}
        >
          ＋ {tr('insertElements')}
        </button>
      )}
      <div className="ne-hint">{tr('hint')}</div>
    </div>
  );
}
