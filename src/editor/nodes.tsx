import React, { useCallback, useRef, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  EdgeProps,
  Handle,
  NodeResizer,
  Position,
  getSmoothStepPath,
  useReactFlow,
} from '@xyflow/react';

const resizeStart = () =>
  window.dispatchEvent(new CustomEvent('gm-resize-start'));

// Grafcet.io-style hover continuations: dashed preset ghosts around a node
// (below / right) that create the default next element, already connected.
export type PresetKey = 'transition' | 'step' | 'action-right' | 'action-below' | 'and' | 'or' | 'loop';
const PRESET_TITLES: Record<PresetKey, { es: string; en: string; glyph: string }> = {
  transition: { es: 'Añadir transición debajo', en: 'Add transition below', glyph: '＋' },
  step: { es: 'Añadir etapa debajo', en: 'Add step below', glyph: '▢' },
  'action-right': { es: 'Añadir acción a la derecha', en: 'Add action to the right', glyph: '▭' },
  'action-below': { es: 'Añadir acción debajo', en: 'Add action below', glyph: '▭' },
  and: { es: 'Divergencia AND debajo', en: 'AND divergence below', glyph: 'Y' },
  or: { es: 'Divergencia OR debajo', en: 'OR divergence below', glyph: 'O' },
  loop: { es: 'Realimentación debajo', en: 'Feedback loop below', glyph: '↑' },
};

function PresetBar({ id, below = [], right = [] }: { id: string; below?: PresetKey[]; right?: PresetKey[] }) {
  const lang = typeof localStorage !== 'undefined' && localStorage.getItem('gm.lang') === 'en' ? 'en' : 'es';
  const fire = (preset: PresetKey) => (e: React.MouseEvent) => {
    e.stopPropagation();
    if ((window as any).__gmLocked) return;
    window.dispatchEvent(new CustomEvent('gm-create-preset', { detail: { id, preset, x: e.clientX, y: e.clientY } }));
  };
  const btn = (p: PresetKey, cls: string) => (
    <button
      key={p}
      type="button"
      className={cls}
      title={PRESET_TITLES[p][lang]}
      aria-label={PRESET_TITLES[p][lang]}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={fire(p)}
    >
      {PRESET_TITLES[p].glyph}
    </button>
  );
  return (
    <>
      {below.length > 0 && <div className="gm-presets">{below.map((p) => btn(p, 'gm-preset'))}</div>}
      {right.map((p) => btn(p, 'gm-preset gm-preset-right'))}
    </>
  );
}

/** Orthogonal (right-angle) edge with editable bend (midpoint) when selected. */
export function OrthogonalEdge(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, selected } = props as any;
  const bend: number = typeof props.data?.bend === 'number' ? props.data.bend : 0.5;
  const rf = useReactFlow();
  const dragRef = useRef<{ startFlow: { x: number; y: number }; startBend: number; axis: 'x' | 'y'; total: number } | null>(null);
  const [edgeHover, setEdgeHover] = useState(false);
  const enterHover = useCallback(() => setEdgeHover(true), []);
  const leaveHover = useCallback(() => setEdgeHover(false), []);
  // Visible on wire hover, when selected, or when an endpoint node is hovered
  // (zero-gap diagrams: the wire itself sits under the node boxes, so wire
  // hover alone can never trigger). 450ms grace latch keeps the button alive
  // while travelling from the wire/node out to the offset button.
  const wantShow = edgeHover || selected || !!(props.data as any)?.showInsert;
  const [shown, setShown] = useState(false);
  React.useEffect(() => {
    if (wantShow) {
      setShown(true);
      return undefined;
    }
    const t = window.setTimeout(() => setShown(false), 800);
    return () => window.clearTimeout(t);
  }, [wantShow]);
  const insertTitle =
    typeof localStorage !== 'undefined' && localStorage.getItem('gm.lang') === 'en'
      ? 'Insert elements here'
      : 'Insertar elementos aquí';

  const vertical =
    sourcePosition === Position.Top || sourcePosition === Position.Bottom;
  const straight =
    (vertical && Math.abs(sourceX - targetX) < 0.5) ||
    (!vertical && Math.abs(sourceY - targetY) < 0.5);

  let path: string;
  let bendPoint = { x: (sourceX + targetX) / 2, y: (sourceY + targetY) / 2 };
  if (straight) {
    path = `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`;
  } else if (vertical) {
    const midY = sourceY + (targetY - sourceY) * bend;
    path = `M ${sourceX} ${sourceY} L ${sourceX} ${midY} L ${targetX} ${midY} L ${targetX} ${targetY}`;
    bendPoint = { x: (sourceX + targetX) / 2, y: midY };
  } else {
    const midX = sourceX + (targetX - sourceX) * bend;
    path = `M ${sourceX} ${sourceY} L ${midX} ${sourceY} L ${midX} ${targetY} L ${targetX} ${targetY}`;
    bendPoint = { x: midX, y: (sourceY + targetY) / 2 };
  }

  // Insertion point at 50% of the path length (shifted along the path when
  // it would collide with the bend handle of a selected edge).
  const _midX = sourceX + (targetX - sourceX) * bend;
  const _midY = sourceY + (targetY - sourceY) * bend;
  const pts = straight
    ? [
        { x: sourceX, y: sourceY },
        { x: targetX, y: targetY },
      ]
    : vertical
      ? [
          { x: sourceX, y: sourceY },
          { x: sourceX, y: _midY },
          { x: targetX, y: _midY },
          { x: targetX, y: targetY },
        ]
      : [
          { x: sourceX, y: sourceY },
          { x: _midX, y: sourceY },
          { x: _midX, y: targetY },
          { x: targetX, y: targetY },
        ];
  const pointAt = (dist: number) => {
    let d = dist;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (d <= len || i === pts.length - 1) {
        const t = len === 0 ? 0 : d / len;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
      d -= len;
    }
    return pts[pts.length - 1];
  };
  const totalLen = pts.reduce((s, p, i) => (i === 0 ? s : s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)), 0);
  let insertDist = totalLen / 2;
  let insertPoint = pointAt(insertDist);
  if (selected && Math.hypot(insertPoint.x - bendPoint.x, insertPoint.y - bendPoint.y) < 34) {
    insertDist = Math.min(totalLen, insertDist + 34);
    insertPoint = pointAt(insertDist);
  }
  // Short edges: offset the button perpendicular to the wire so it does not
  // sit squeezed between (or under) the neighbouring elements.
  const perpOffset = totalLen < 130 ? Math.min(60, 130 - totalLen) : 0;
  let insertRenderPoint = insertPoint;
  if (perpOffset > 0) {
    const a = pointAt(Math.max(0, insertDist - 1));
    const b = pointAt(Math.min(totalLen, insertDist + 1));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // Fixed side: right of vertical wires, above horizontal ones — clear of
    // both neighbouring boxes even on zero-gap imported diagrams.
    const verticalSeg = Math.abs(dy) >= Math.abs(dx);
    insertRenderPoint = {
      x: insertPoint.x + (verticalSeg ? perpOffset : 0),
      y: insertPoint.y + (verticalSeg ? 0 : -perpOffset),
    };
  }

  const onBendPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if ((window as any).__gmLocked) return;
      e.stopPropagation();
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('gm-edge-drag-start'));
      const total = vertical ? targetY - sourceY : targetX - sourceX;
      dragRef.current = {
        startFlow: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
        startBend: bend,
        axis: vertical ? 'y' : 'x',
        total,
      };
      const move = (ev: PointerEvent) => {
        const cur = dragRef.current;
        if (!cur || Math.abs(cur.total) < 1) return;
        const p = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
        const delta = cur.axis === 'y' ? p.y - cur.startFlow.y : p.x - cur.startFlow.x;
        const nb = Math.min(1.5, Math.max(-0.5, cur.startBend + delta / cur.total));
        rf.setEdges((eds) =>
          eds.map((ed) => (ed.id === id ? { ...ed, data: { ...(ed.data || {}), bend: nb } } : ed)),
        );
      };
      const up = () => {
        dragRef.current = null;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [bend, id, rf, targetX, targetY, vertical],
  );

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ strokeWidth: selected ? 4 : 3, stroke: selected ? 'var(--accent)' : undefined }}
        interactionWidth={18}
      />
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={18}
        style={{ pointerEvents: 'stroke' }}
        onMouseEnter={enterHover}
        onMouseLeave={leaveHover}
      />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="gm-edge-insert"
          aria-label={insertTitle}
          title={insertTitle}
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${insertRenderPoint.x}px, ${insertRenderPoint.y}px)`,
            opacity: shown ? 1 : 0,
            pointerEvents: shown ? 'auto' : 'none',
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseEnter={enterHover}
          onMouseLeave={leaveHover}
          onClick={(e) => {
            e.stopPropagation();
            if ((window as any).__gmLocked) return;
            window.dispatchEvent(new CustomEvent('gm-insert-edge', { detail: { edgeId: id, point: insertPoint } }));
          }}
        >
          +
        </button>
      </EdgeLabelRenderer>
      {selected && (
        <EdgeLabelRenderer>
          <button
            type="button"
            aria-label="Bend"
            className="edge-bend-handle"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${bendPoint.x}px, ${bendPoint.y}px)`,
              pointerEvents: 'all',
            }}
            onPointerDown={onBendPointerDown}
            onClick={(e) => e.stopPropagation()}
          />
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** Bidirectional handle pair: grafcet.io allows edges to start/end at any point.
 *  `order` decides which type sits on top (wins the pointer/drag direction):
 *  last listed renders on top. Default: source on top (drag FROM here). */
function BiHandle({
  id,
  position,
  style,
  order = ['target', 'source'],
}: {
  id: string;
  position: Position;
  style?: React.CSSProperties;
  order?: Array<'target' | 'source'>;
}) {
  return (
    <>
      {order.map((ht) => (
        <Handle key={ht} id={id} type={ht} position={position} style={style} />
      ))}
    </>
  );
}

const sel = (p: any) => (p.selected ? ' is-selected' : '');

function useResizePatch(id: string) {
  const rf = useReactFlow();
  return useCallback(
    (patchNode: (n: any) => any) => {
      rf.setNodes((nds) => nds.map((n) => (n.id === id ? patchNode(n) : n)) as any);
    },
    [id, rf],
  );
}

/** Horizontal width drag starting from a box-attached handle (no oversized
 *  NodeResizer bounds spilling over neighbouring lines). */
function useWidthDrag(currentWidth: number, apply: (w: number) => void, minW = 120, maxW = 1000) {
  const rf = useReactFlow();
  return useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('gm-resize-start'));
      const startX = e.clientX;
      const startW = currentWidth;
      const zoom = rf.getZoom() || 1;
      const move = (ev: PointerEvent) => {
        const w = Math.min(maxW, Math.max(minW, Math.round(startW + (ev.clientX - startX) / zoom)));
        apply(w);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [apply, currentWidth, maxW, minW, rf],
  );
}

export function StepNode(props: any) {
  const t = props.type as string;
  const w = props.width || props.data?.size || 60;
  const h = props.height || props.data?.size || 60;
  const patch = useResizePatch(props.id);
  return (
    <div
      className={`gm-step step-${t}${sel(props)}${props.data?.__simActive ? ' gm-sim-active' : ''}${
        props.data?.__simConflict ? ' gm-sim-conflict' : ''
      }`}
      style={{ width: w, height: h }}
    >
      <NodeResizer
        isVisible={props.selected}
        minWidth={36}
        maxWidth={180}
        minHeight={36}
        maxHeight={180}
        onResizeStart={resizeStart}
        onResize={(_, params) =>
          patch((n) => ({ ...n, width: params.width, height: params.height, data: { ...n.data, size: Math.round(params.width) } }))
        }
      />
      <BiHandle id="top" position={Position.Top} />
      <BiHandle id="bottom" position={Position.Bottom} />
      <BiHandle id="right" position={Position.Right} />
      {t === 'initialStep' && <div className="gm-step-inner-border" />}
      {t === 'enclosingStep' && (
        <>
          <span className="gm-vline" style={{ left: Math.round(w * 0.27) }} />
          <span className="gm-vline" style={{ right: Math.round(w * 0.27) }} />
        </>
      )}
      {t === 'macroStep' && (
        <>
          <span className="gm-hline" style={{ top: Math.round(h * 0.27) }} />
          <span className="gm-hline" style={{ bottom: Math.round(h * 0.27) }} />
        </>
      )}
      <span className="gm-node-text">{props.data?.label ?? ''}</span>
      <PresetBar id={props.id} below={['transition', 'loop']} right={['action-right']} />
    </div>
  );
}

export function TransitionNode(props: any) {
  const d = props.data || {};
  const w = props.width || d.length || 84;
  const h = props.height || 90;
  const patch = useResizePatch(props.id);
  const applyW = useCallback(
    (nw: number) => patch((n) => ({ ...n, width: nw, data: { ...n.data, length: nw } })),
    [patch],
  );
  const dragRight = useWidthDrag(w, applyW, 40, 240);
  return (
    <div className={`gm-transition${sel(props)}`} style={{ width: w, height: h }}>
      {/* Spine offset 30px from left edge, matching grafcet.io geometry. */}
      <BiHandle id="top" position={Position.Top} style={{ left: 30, top: '50%' }} />
      <BiHandle id="bottom" position={Position.Bottom} style={{ left: 30, top: '50%', bottom: 'auto' }} />
      <span className="gm-transition-bar" />
      {d.comment ? <span className="gm-transition-comment">{d.comment}</span> : null}
      <span className="gm-transition-label">{d.label ?? ''}</span>
      <PresetBar id={props.id} below={['step', 'and', 'or', 'loop']} />
      {props.selected && (
        <div
          className="gm-resize-handle gm-resize-handle-mid"
          style={{ right: -6, top: '50%', transform: 'translateY(-50%)' }}
          onPointerDown={dragRight}
        />
      )}
    </div>
  );
}

function ActionGlyphs({ d }: { d: any }) {
  const at = d.actionType || 'continuous';
  return (
    <div className="gm-action-anno">
      <span className="gm-action-anno-left">
        {at === 'set' ? '↑' : at === 'delayed' || at === 'limited' ? d.time || '' : ''}
      </span>
      <span className="gm-action-anno-right">
        {at === 'reset' ? '↓' : at === 'conditional' ? d.condition || '' : ''}
      </span>
    </div>
  );
}

export function ActionNode(props: any) {
  const d = props.data || {};
  const w = props.width || d.measuredWidth || d.lastMeasuredWidth || undefined;
  const patch = useResizePatch(props.id);
  const applyW = useCallback(
    (nw: number) => patch((n) => ({ ...n, width: nw, data: { ...n.data, measuredWidth: nw } })),
    [patch],
  );
  const dragRight = useWidthDrag(w || 220, applyW, 120, 1000);
  return (
    <div
      className={`gm-action${sel(props)}${props.data?.__simActive ? ' gm-sim-on' : ''}${
        props.data?.__simConflict ? ' gm-sim-conflict' : ''
      }`}
      style={{ width: w }}
    >
      {/* Handles at box centre height (node.y+60), like grafcet.io geometry. */}
      <BiHandle id="left" position={Position.Left} style={{ top: 60 }} />
      <BiHandle id="right" position={Position.Right} style={{ top: 60 }} />
      <ActionGlyphs d={d} />
      <div className="gm-action-box">
        <span className="gm-node-text gm-action-label">{d.label ?? ''}</span>
        {props.selected && (
          <>
            <div
              className="gm-resize-handle gm-resize-handle-mid"
              style={{ right: -6, top: '50%', transform: 'translateY(-50%)' }}
              onPointerDown={dragRight}
            />
            <div
              className="gm-resize-handle gm-resize-handle-corner"
              style={{ right: -6, bottom: -6 }}
              onPointerDown={dragRight}
            />
          </>
        )}
      </div>
      <PresetBar id={props.id} below={['action-below']} right={['action-right']} />
    </div>
  );
}

export function ForcedNode(props: any) {
  const d = props.data || {};
  const w = props.width || 200;
  const patch = useResizePatch(props.id);
  return (
    <div className={`gm-forced${sel(props)}`} style={{ width: w }}>
      <NodeResizer
        isVisible={props.selected}
        minWidth={110}
        maxWidth={600}
        minHeight={56}
        maxHeight={56}
        onResizeStart={resizeStart}
        onResize={(_, params) =>
          patch((n) => ({ ...n, width: params.width, data: { ...n.data, measuredWidth: Math.round(params.width) } }))
        }
      />
      <BiHandle id="left" position={Position.Left} />
      <BiHandle id="right" position={Position.Right} />
      <div className="gm-forced-box" style={{ width: w }}>
        <span className="gm-node-text">{d.label ?? ''}</span>
      </div>
      <PresetBar id={props.id} below={['step']} />
    </div>
  );
}

export function DivergenceNode(props: any) {
  const d = props.data || {};
  const w = Number(d.width || 260);
  const isAnd = String(props.type).startsWith('and');
  // Offsets actually used by this diagram's edges (injected at import) plus a
  // regular 100px grid — grafcet.io encodes attachment x as handle suffix*10.
  const handles: number[] = Array.isArray(d.handleOffsets) && d.handleOffsets.length
    ? d.handleOffsets
    : (() => {
        const arr: number[] = [];
        for (let off = 0; off <= w; off += 50) arr.push(off);
        if (arr[arr.length - 1] !== w) arr.push(w);
        return arr;
      })();
  // Handle stacking decides drag direction (topmost handle wins the pointer):
  // splits are entered from above and exited below; joins are the opposite.
  // Existing reversed edges still render (both types exist), but dragging
  // FROM a bar now starts the connection in the correct direction.
  const isJoinType = String(props.type).includes('Join');
  const topOrder: Array<'target' | 'source'> = isJoinType ? ['target', 'source'] : ['source', 'target'];
  const bottomOrder: Array<'target' | 'source'> = isJoinType ? ['source', 'target'] : ['target', 'source'];
  return (
    <div className={`gm-divergence${sel(props)}`} style={{ width: w, height: 16 }}>
      {handles.map((off) => (
        <React.Fragment key={off}>
          {topOrder.map((ht) => (
            <Handle
              key={`top-${ht}`}
              id={`handle-${off / 10}`}
              type={ht}
              position={Position.Top}
              style={{ left: off, top: 0 }}
              className="gm-handle-div"
            />
          ))}
          {bottomOrder.map((ht) => (
            <Handle
              key={`bot-${ht}`}
              id={`source-${off / 10}`}
              type={ht}
              position={Position.Bottom}
              style={{ left: off, bottom: 0 }}
              className="gm-handle-div"
            />
          ))}
        </React.Fragment>
      ))}
      {isAnd ? (
        <>
          <span className="gm-div-line" style={{ top: 2 }} />
          <span className="gm-div-line" style={{ bottom: 2 }} />
        </>
      ) : (
        <span className="gm-div-line" style={{ top: 7 }} />
      )}
      {d.label ? <span className="gm-div-label">{d.label}</span> : null}
      <PresetBar
        id={props.id}
        below={isJoinType || props.type === 'andNode' || props.type === 'orNode' ? ['transition'] : ['step']}
      />
    </div>
  );
}

export function LoopNode(props: any) {
  const d = props.data || {};
  return (
    <div className={`gm-loop${sel(props)}`} style={{ width: 24, height: 64 }}>
      {/* Feedback exits upward (source on top at top); entry from the
          transition above lands on the bottom handle (target on top). */}
      <BiHandle id="top" position={Position.Top} style={{ left: '50%' }} />
      <BiHandle id="bottom" position={Position.Bottom} style={{ left: '50%' }} order={['source', 'target']} />
      <span className="gm-loop-line" />
      <span className="gm-tri-up" />
      {d.marker ? <span className="gm-marker-right">{d.marker}</span> : null}
    </div>
  );
}

export function JumpNode(props: any) {
  const d = props.data || {};
  const down = props.type === 'startLoop';
  return (
    <div className={`gm-jump${sel(props)}`} style={{ width: 48, height: 48 }}>
      {/* Spine at +30px (like transitions); flow enters at top, exits at bottom. */}
      <BiHandle id="top" position={Position.Top} style={{ left: 30 }} order={['source', 'target']} />
      <BiHandle id="bottom" position={Position.Bottom} style={{ left: 30 }} order={['target', 'source']} />
      <svg className="gm-jump-svg" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
        <line x1="30" y1="0" x2="30" y2="48" />
        {down ? (
          <path d="M 24 19 L 36 19 L 30 31 Z" />
        ) : (
          <path d="M 24 29 L 36 29 L 30 17 Z" />
        )}
      </svg>
      {d.marker ? <span className="gm-jump-marker">{d.marker}</span> : null}
    </div>
  );
}

export function BoxNode(props: any) {
  const d = props.data || {};
  const patch = useResizePatch(props.id);
  return (
    <div
      className={`gm-box${sel(props)}`}
      style={{ width: Number(d.width || 360), height: Number(d.height || 240) }}
    >
      <NodeResizer
        isVisible={props.selected}
        minWidth={120}
        minHeight={80}
        maxWidth={3000}
        maxHeight={3000}
        onResizeStart={resizeStart}
        onResize={(_, params) =>
          patch((n) => ({
            ...n,
            width: params.width,
            height: params.height,
            data: { ...n.data, width: Math.round(params.width), height: Math.round(params.height) },
          }))
        }
      />
      {d.topLabel ? <span className="gm-box-top">{d.topLabel}</span> : null}
      {d.bottomLabel ? <span className="gm-box-bottom">{d.bottomLabel}</span> : null}
    </div>
  );
}

export function TextNode(props: any) {
  const d = props.data || {};
  return (
    <div
      className="gm-text"
      style={{ fontSize: Number(d.fontSize || 16), fontWeight: d.bold ? 700 : 400 }}
    >
      {d.label || ''}
    </div>
  );
}

export const nodeTypes: Record<string, any> = {
  step: StepNode,
  initialStep: StepNode,
  enclosingStep: StepNode,
  macroStep: StepNode,
  transition: TransitionNode,
  startTransition: TransitionNode,
  pitTransition: TransitionNode,
  action: ActionNode,
  forcedCommand: ForcedNode,
  andSplit: DivergenceNode,
  andNode: DivergenceNode,
  orSplit: DivergenceNode,
  orNode: DivergenceNode,
  andJoin: DivergenceNode,
  orJoin: DivergenceNode,
  loopNode: LoopNode,
  startLoop: JumpNode,
  endLoop: JumpNode,
  boxNode: BoxNode,
  text: TextNode,
};

export const edgeTypes = { grafcet: OrthogonalEdge };
export const defaultEdgeOptions = {
  type: 'grafcet',
  markerEnd: { type: 'arrowclosed' as const, width: 5, height: 5, color: 'var(--ink)' },
};
