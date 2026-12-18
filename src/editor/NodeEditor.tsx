import React, { useEffect, useMemo, useState } from 'react';
import { ACTION_TYPES, STEP_TYPES, TRANSITION_TYPES, type SymbolEntry } from '../domain/model';
import {
  actionsToText,
  conditionsToText,
  STATE_SUGGESTIONS,
  type ActionRow,
  type ConditionOp,
  type ConditionRow,
} from '../domain/structured';
import { issueText, type Issue } from '../domain/validate';
import type { DictKey } from '../domain/i18n';

interface Props {
  node: any;
  allNodes: any[];
  edges: any[];
  symbols?: SymbolEntry[];
  nodeIssues: Issue[];
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onPatch: (id: string, data: Record<string, any>, newType?: string) => void;
  onDelete: (id: string) => void;
  onCreateNext: (id: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onCenterNode: (nodeId: string) => void;
  onOpenPicker: (nodeId: string) => void;
  connSignal?: number;
  onClose: () => void;
}

const STEP_GLYPHS: Record<string, string> = {
  step: '▢',
  initialStep: '▣',
  enclosingStep: '▦',
  macroStep: '☰',
};
const TRANS_GLYPHS: Record<string, string> = {
  transition: '⊣⊢',
  startTransition: '⊢',
  pitTransition: '⊣',
};
const ACTION_GLYPHS: Record<string, string> = {
  continuous: '▭',
  set: '↑',
  reset: '↓',
  delayed: '◷',
  limited: '⏱',
  pulse: '⚡',
  conditional: '?',
};
const actionTitleKey = (at: string): DictKey =>
  ({
    continuous: 'atContinuous',
    set: 'atSet',
    reset: 'atReset',
    delayed: 'atDelayed',
    limited: 'atLimited',
    pulse: 'atPulse',
    conditional: 'atConditional',
  } as Record<string, DictKey>)[at] || 'atContinuous';

export default function NodeEditor({
  node,
  allNodes,
  edges,
  symbols = [],
  nodeIssues,
  lang,
  tr,
  onPatch,
  onDelete,
  onCreateNext,
  onSelectEdge,
  onCenterNode,
  onOpenPicker,
  connSignal,
  onClose,
}: Props) {
  const [mode, setMode] = useState<'props' | 'conn'>('props');
  const [structOpen, setStructOpen] = useState(true);
  useEffect(() => {
    if (connSignal && connSignal > 0) setMode('conn');
  }, [connSignal]);
  const byId = useMemo(() => new Map(allNodes.map((n) => [n.id, n])), [allNodes]);
  const incoming = edges.filter((e) => e.target === node.id);
  const outgoing = edges.filter((e) => e.source === node.id);
  const nlabel = (n: any) => {
    if (!n) return '?';
    const lbl = n.data?.comment || n.data?.label || '';
    return `${n.type}${lbl ? ` “${lbl}”` : ''}`;
  };
  const [draft, setDraft] = useState<Record<string, any>>(node.data || {});
  useEffect(() => {
    setDraft(node.data || {});
  }, [node.id, node.type]);

  const commit = (patch?: Record<string, any>, newType?: string) => {
    const merged = { ...draft, ...(patch || {}) };
    if (newType && (newType.includes('Loop') || newType === 'loopNode')) {
      merged.marker = merged.marker ?? merged.label ?? '';
      merged.label = merged.marker;
    }
    onPatch(node.id, merged, newType);
  };
  const set = (k: string, v: any) => setDraft((d) => ({ ...d, [k]: v }));
  const blurCommit = () => commit();

  const condRows: ConditionRow[] = Array.isArray(draft.conditions) ? draft.conditions : [];
  const actionRows: ActionRow[] = Array.isArray(draft.actions) ? draft.actions : [];
  const hasCondRows = condRows.some((r) => String(r?.symbol ?? '').trim());
  const hasActionRows = actionRows.some((r) => String(r?.symbol ?? '').trim());

  // Structured rows edit both the row array and the generated text field the
  // canvas/simulator read (`comment` for transitions, `label` for actions).
  const setCondRows = (rows: ConditionRow[], commitNow = false, clearWhenEmpty = false) => {
    const next: Record<string, any> = { ...draft, conditions: rows };
    if (rows.some((r) => String(r?.symbol ?? '').trim())) next.comment = conditionsToText(rows);
    else if (clearWhenEmpty) next.comment = '';
    setDraft(next);
    if (commitNow) onPatch(node.id, next);
  };
  const setActionRows = (rows: ActionRow[], commitNow = false, clearWhenEmpty = false) => {
    const next: Record<string, any> = { ...draft, actions: rows };
    if (rows.some((r) => String(r?.symbol ?? '').trim())) next.label = actionsToText(rows);
    else if (clearWhenEmpty) next.label = '';
    setDraft(next);
    if (commitNow) onPatch(node.id, next);
  };

  const type = node.type as string;
  const isStep = STEP_TYPES.includes(type);
  const isTrans = TRANSITION_TYPES.includes(type);
  const isAction = type === 'action';
  const isForced = type === 'forcedCommand';
  const isDiv = type.includes('Split') || type.includes('Join') || type === 'andNode' || type === 'orNode';
  const isLoop = type === 'loopNode' || type === 'startLoop' || type === 'endLoop';
  const descKey = (`desc_${type}` as DictKey) in ({ desc_step: 1 } as any) || true;
  const title =
    isAction
      ? tr(actionTitleKey(String(draft.actionType || 'continuous')))
      : tr((`desc_${type}` as DictKey) || 'desc_step');

  const typeRow = (types: string[], glyphs: Record<string, string>) => (
    <div className="ne-types">
      {types.map((t) => (
        <button
          key={t}
          type="button"
          className={`ne-type-btn ${t === type ? 'active' : ''}`}
          title={tr((`desc_${t}` as DictKey) || 'desc_step')}
          onClick={() => commit(undefined, t)}
        >
          {glyphs[t] || t}
        </button>
      ))}
    </div>
  );

  const textInput = (
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
    extra?: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <input
      className="ne-input"
      value={value ?? ''}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onBlur={blurCommit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') onClose();
      }}
      {...extra}
    />
  );

  return (
    <div className="node-editor" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ne-header">
        <span className="ne-title">{title}</span>
        <span className="ne-header-actions">
          <div className="ne-view-seg" role="tablist" aria-label={tr('connections')}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'props'}
              className={mode === 'props' ? 'active' : ''}
              onClick={() => setMode('props')}
            >
              {tr('itemProps')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'conn'}
              className={mode === 'conn' ? 'active' : ''}
              onClick={() => setMode('conn')}
            >
              {tr('connections')}
              {nodeIssues.length > 0 && <span className="conn-badge">{nodeIssues.length}</span>}
            </button>
          </div>
          <button type="button" className="icon-btn" title={`${tr('symbols')} (Ctrl+Space)`} onClick={() => onOpenPicker(node.id)}>
            fx
          </button>
          <button type="button" className="icon-btn" title={tr('createNext')} onClick={() => onCreateNext(node.id)}>
            ＋
          </button>
          <button type="button" className="icon-btn danger" title={tr('delete')} onClick={() => onDelete(node.id)}>
            🗑
          </button>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </span>
      </div>

      {mode === 'props' ? (
      <div className="ne-body">
        {isStep && (
          <>
            {typeRow(STEP_TYPES, STEP_GLYPHS)}
            <div className="ne-row">
              {textInput(String(draft.label ?? ''), (v) => set('label', v), tr('number'))}
              <label className="ne-label">
                {tr('size')}
                <input
                  className="ne-input ne-num"
                  type="number"
                  min={36}
                  max={180}
                  value={Number(draft.size || 60)}
                  onChange={(e) => set('size', Number(e.target.value))}
                  onBlur={blurCommit}
                />
              </label>
            </div>
          </>
        )}

        {isTrans && (
          <>
            {typeRow(TRANSITION_TYPES, TRANS_GLYPHS)}
            <div className="ne-row">
              {textInput(
                String(draft.comment ?? ''),
                (v) => set('comment', v),
                tr('commentPh'),
                hasCondRows ? { readOnly: true, title: conditionsToText(condRows) } : undefined,
              )}
              {textInput(String(draft.label ?? ''), (v) => set('label', v), tr('number'))}
              <span className="ne-chips">
                <button type="button" title={tr('alwaysTrue')} onClick={() => { set('label', '1'); commit({ label: '1' }); }}>
                  1̲
                </button>
                <button type="button" onClick={() => { const v = `${draft.label || ''}↑`; set('label', v); commit({ label: v }); }}>
                  ↑
                </button>
                <button type="button" onClick={() => { const v = `${draft.label || ''}↓`; set('label', v); commit({ label: v }); }}>
                  ↓
                </button>
              </span>
            </div>
            <div className="ne-struct">
              <button
                type="button"
                className="ne-struct-head"
                aria-expanded={structOpen}
                onClick={() => setStructOpen((v) => !v)}
              >
                <span className="ne-struct-chev">{structOpen ? '▾' : '▸'}</span>
                <span>{tr('conditionSection')}</span>
                {condRows.length > 0 && (
                  <span className="ne-struct-count">
                    {condRows.filter((r) => String(r.symbol || '').trim()).length}
                  </span>
                )}
              </button>
              {structOpen && (
                <div className="ne-struct-body">
                  {condRows.map((r, i) => (
                    <div className="ne-struct-row" key={i}>
                      {i > 0 && (
                        <select
                          className="ne-input ne-op"
                          aria-label={tr('logicOperator')}
                          value={r.op === 'OR' ? 'OR' : 'AND'}
                          onChange={(e) =>
                            setCondRows(
                              condRows.map((x, j) =>
                                j === i ? { ...x, op: e.target.value as ConditionOp } : x,
                              ),
                              true,
                            )
                          }
                        >
                          <option value="AND">AND</option>
                          <option value="OR">OR</option>
                        </select>
                      )}
                      <input
                        className="ne-input ne-sym"
                        list="ne-symbol-list"
                        value={r.symbol}
                        placeholder={tr('symbol')}
                        onChange={(e) =>
                          setCondRows(
                            condRows.map((x, j) => (j === i ? { ...x, symbol: e.target.value } : x)),
                          )
                        }
                        onBlur={blurCommit}
                      />
                      <span className="ne-struct-eq">=</span>
                      <input
                        className="ne-input ne-state"
                        list="ne-state-list"
                        value={r.state}
                        placeholder={tr('state')}
                        onChange={(e) =>
                          setCondRows(
                            condRows.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)),
                          )
                        }
                        onBlur={blurCommit}
                      />
                      <button
                        type="button"
                        className="icon-btn ne-row-del"
                        title={tr('delete')}
                        onClick={() => setCondRows(condRows.filter((_, j) => j !== i), true, true)}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn small ne-add-row"
                    onClick={() => setCondRows([...condRows, { symbol: '', state: '1', op: 'AND' }], true)}
                  >
                    ＋ {tr('addCondition')}
                  </button>
                  <datalist id="ne-symbol-list">
                    {symbols.map((s, i) => (
                      <option
                        key={`${s.name}-${i}`}
                        value={s.name}
                        label={[s.address, s.description].filter(Boolean).join(' — ') || s.kind}
                      />
                    ))}
                  </datalist>
                  <datalist id="ne-state-list">
                    {STATE_SUGGESTIONS.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>
              )}
            </div>
            <label className="ne-label">
              {tr('length')} (px)
              <input
                className="ne-input ne-num"
                type="number"
                min={40}
                max={240}
                value={Number(draft.length || 84)}
                onChange={(e) => set('length', Number(e.target.value))}
                onBlur={blurCommit}
              />
            </label>
          </>
        )}

        {isAction && (
          <>
            <div className="ne-types">
              {ACTION_TYPES.map((at) => (
                <button
                  key={at}
                  type="button"
                  className={`ne-type-btn ${draft.actionType === at ? 'active' : ''}`}
                  title={tr(actionTitleKey(at))}
                  onClick={() => {
                    set('actionType', at);
                    commit({ actionType: at });
                  }}
                >
                  {ACTION_GLYPHS[at]}
                </button>
              ))}
            </div>
            {textInput(
              String(draft.label ?? ''),
              (v) => set('label', v),
              tr('actionTextPh'),
              hasActionRows ? { readOnly: true, title: actionsToText(actionRows) } : undefined,
            )}
            {(draft.actionType === 'delayed' || draft.actionType === 'limited') &&
              textInput(String(draft.time ?? ''), (v) => set('time', v), tr('timePh'))}
            {draft.actionType === 'conditional' &&
              textInput(String(draft.condition ?? ''), (v) => set('condition', v), tr('extraConditionPh'))}
            <div className="ne-struct">
              <button
                type="button"
                className="ne-struct-head"
                aria-expanded={structOpen}
                onClick={() => setStructOpen((v) => !v)}
              >
                <span className="ne-struct-chev">{structOpen ? '▾' : '▸'}</span>
                <span>{tr('actionSection')}</span>
                {actionRows.length > 0 && (
                  <span className="ne-struct-count">
                    {actionRows.filter((r) => String(r.symbol || '').trim()).length}
                  </span>
                )}
              </button>
              {structOpen && (
                <div className="ne-struct-body">
                  {actionRows.map((r, i) => (
                    <div className="ne-struct-row" key={i}>
                      <input
                        className="ne-input ne-sym"
                        list="ne-symbol-list"
                        value={r.symbol}
                        placeholder={tr('symbol')}
                        onChange={(e) =>
                          setActionRows(
                            actionRows.map((x, j) => (j === i ? { ...x, symbol: e.target.value } : x)),
                          )
                        }
                        onBlur={blurCommit}
                      />
                      <span className="ne-struct-eq">=</span>
                      <input
                        className="ne-input ne-state"
                        list="ne-state-list"
                        value={r.state}
                        placeholder={tr('state')}
                        onChange={(e) =>
                          setActionRows(
                            actionRows.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)),
                          )
                        }
                        onBlur={blurCommit}
                      />
                      <button
                        type="button"
                        className="icon-btn ne-row-del"
                        title={tr('delete')}
                        onClick={() => setActionRows(actionRows.filter((_, j) => j !== i), true, true)}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn small ne-add-row"
                    onClick={() => setActionRows([...actionRows, { symbol: '', state: '1' }], true)}
                  >
                    ＋ {tr('addActionRow')}
                  </button>
                  <datalist id="ne-symbol-list">
                    {symbols.map((s, i) => (
                      <option
                        key={`${s.name}-${i}`}
                        value={s.name}
                        label={[s.address, s.description].filter(Boolean).join(' — ') || s.kind}
                      />
                    ))}
                  </datalist>
                  <datalist id="ne-state-list">
                    {STATE_SUGGESTIONS.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>
              )}
            </div>
            <label className="ne-label">
              {tr('width')} (px)
              <input
                className="ne-input ne-num"
                type="number"
                min={120}
                max={1000}
                placeholder="auto"
                value={draft.measuredWidth ?? ''}
                onChange={(e) => set('measuredWidth', e.target.value === '' ? undefined : Number(e.target.value))}
                onBlur={blurCommit}
              />
            </label>
          </>
        )}

        {isForced && (
          <>
            {textInput(String(draft.label ?? ''), (v) => set('label', v), 'G1 {}')}
            {textInput(String(draft.condition ?? ''), (v) => set('condition', v), tr('extraConditionPh'))}
          </>
        )}

        {isDiv && (
          <>
            {typeRow(['andSplit', 'orSplit', 'andJoin', 'orJoin'], {
              andSplit: '═',
              orSplit: '─',
              andJoin: '═',
              orJoin: '─',
            })}
            <div className="ne-row">
              <label className="ne-label">
                {tr('width')}
                <input
                  className="ne-input ne-num"
                  type="number"
                  min={40}
                  step={10}
                  value={Number(draft.width || 260)}
                  onChange={(e) => set('width', Number(e.target.value))}
                  onBlur={blurCommit}
                />
              </label>
              {textInput(String(draft.label ?? ''), (v) => set('label', v), tr('titlePh'))}
            </div>
          </>
        )}

        {isLoop && (
          <>
            {typeRow(['loopNode', 'startLoop', 'endLoop'], { loopNode: '↑', startLoop: '↓', endLoop: '↑' })}
            {textInput(String(draft.marker ?? draft.label ?? ''), (v) => {
              set('marker', v);
              set('label', v);
            }, tr('marker'))}
          </>
        )}

        {type === 'boxNode' && (
          <>
            <div className="ne-row">
              {textInput(String(draft.topLabel ?? ''), (v) => set('topLabel', v), tr('blockNumber'))}
              {textInput(String(draft.bottomLabel ?? ''), (v) => set('bottomLabel', v), tr('blockName'))}
            </div>
            <div className="ne-row">
              <label className="ne-label">
                {tr('width')}
                <input className="ne-input ne-num" type="number" min={80} step={10} value={Number(draft.width || 360)} onChange={(e) => set('width', Number(e.target.value))} onBlur={blurCommit} />
              </label>
              <label className="ne-label">
                {tr('height')}
                <input className="ne-input ne-num" type="number" min={60} step={10} value={Number(draft.height || 240)} onChange={(e) => set('height', Number(e.target.value))} onBlur={blurCommit} />
              </label>
            </div>
          </>
        )}

        {type === 'text' && (
          <>
            {textInput(String(draft.label ?? ''), (v) => set('label', v), tr('titlePh'))}
            <div className="ne-row">
              <label className="ne-label">
                {tr('fontSize')}: {Number(draft.fontSize || 16)}
                <input type="range" min={10} max={36} value={Number(draft.fontSize || 16)} onChange={(e) => { set('fontSize', Number(e.target.value)); commit({ fontSize: Number(e.target.value) }); }} />
              </label>
              <label className="ne-check">
                <input type="checkbox" checked={!!draft.bold} onChange={(e) => { set('bold', e.target.checked); commit({ bold: e.target.checked }); }} />
                {tr('bold')}
              </label>
            </div>
          </>
        )}

        {!isStep && !isTrans && !isAction && !isForced && !isDiv && !isLoop && type !== 'boxNode' && type !== 'text' && (
          <>{textInput(String(draft.label ?? ''), (v) => set('label', v), tr('titlePh'))}</>
        )}
      </div>
      ) : (
      <div className="ne-body ne-body-conn">
        {nodeIssues.map((iss, i) => (
          <div key={i} className="conn-alert">
            ⚠ {issueText(lang, iss, tr)}
          </div>
        ))}
        <div className="conn-section">{tr('incoming')}</div>
        {incoming.length === 0 && <div className="conn-empty">{tr('noConnections')}</div>}
        {incoming.map((e) => {
          const nb = byId.get(e.source);
          return (
            <div key={e.id} style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="conn-row" onClick={() => onSelectEdge(e.id)}>
                <span className="conn-arrow">←</span>
                <span>
                  {nlabel(nb)} · {e.sourceHandle || '—'} → {e.targetHandle || '—'}
                </span>
              </button>
              <button
                type="button"
                className="conn-locate"
                title={tr('locate')}
                onClick={() => nb && onCenterNode(nb.id)}
              >
                ◎
              </button>
            </div>
          );
        })}
        <div className="conn-section">{tr('outgoing')}</div>
        {outgoing.length === 0 && <div className="conn-empty">{tr('noConnections')}</div>}
        {outgoing.map((e) => {
          const nb = byId.get(e.target);
          return (
            <div key={e.id} style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="conn-row" onClick={() => onSelectEdge(e.id)}>
                <span className="conn-arrow">→</span>
                <span>
                  {e.sourceHandle || '—'} → {nlabel(nb)} · {e.targetHandle || '—'}
                </span>
              </button>
              <button
                type="button"
                className="conn-locate"
                title={tr('locate')}
                onClick={() => nb && onCenterNode(nb.id)}
              >
                ◎
              </button>
            </div>
          );
        })}
      </div>
      )}
      <div className="ne-hint">{tr('hint')}</div>
    </div>
  );
}
