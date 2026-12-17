import React, { useMemo, useRef, useState } from 'react';
import { SymbolEntry, SymbolKind } from '../domain/model';
import { parsePlcCsv } from '../domain/csvImport';
import { PLC_FORMATS, acceptForFormat, type PlcFormat, type PlcVendor } from '../domain/csvExport';
import { parsePlcXlsx } from '../domain/xlsx';
import { parsePlcXml } from '../domain/siemens';
import type { DictKey } from '../domain/i18n';
import type { SimInputMeta } from '../simulation/state';

const KIND_LABELS: Record<SymbolKind, { es: string; en: string }> = {
  input: { es: 'Entrada', en: 'Input' },
  output: { es: 'Salida', en: 'Output' },
  step: { es: 'Etapa', en: 'Step' },
  transition: { es: 'Transición', en: 'Transition' },
  action: { es: 'Acción', en: 'Action' },
  variable: { es: 'Variable', en: 'Variable' },
};
const KINDS = Object.keys(KIND_LABELS) as SymbolKind[];

// ---- Symbol table editor ----------------------------------------------------

interface TableProps {
  symbols: SymbolEntry[];
  diagramTitle?: string;
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onChange: (list: SymbolEntry[]) => void;
  onClose: () => void;
  onExportSymbols?: (vendor: PlcVendor, fmt: PlcFormat) => void;
  usageCounts?: Record<string, number>;
  /** Docked mode: render the table inline (left column) instead of a modal. */
  docked?: boolean;
  /** Live simulation wiring (the Live value column, only meaningful while simulating). */
  simulating?: boolean;
  liveInputs?: Record<string, number>;
  liveInputMeta?: SimInputMeta[];
  onSetLiveInput?: (name: string, value: number) => void;
  onPulseLiveInput?: (name: string, down: boolean) => void;
  /** Offer the diagram's own detected inputs as table rows. */
  detectedEntries?: SymbolEntry[];
}

export function SymbolsDialog({ symbols, diagramTitle, lang, tr, onChange, onClose, onExportSymbols, usageCounts, docked, simulating, liveInputs, liveInputMeta, onSetLiveInput, onPulseLiveInput, detectedEntries }: TableProps) {
  const [list, setList] = useState<SymbolEntry[]>(symbols);
  const [importMsg, setImportMsg] = useState('');
  const [vendor, setVendor] = useState<PlcVendor>('siemens');
  const [format, setFormat] = useState<PlcFormat>('xlsx');
  const changeVendor = (v: PlcVendor) => {
    setVendor(v);
    setFormat(PLC_FORMATS[v][0]);
  };
  const importRef = useRef<HTMLInputElement>(null);
  const update = (next: SymbolEntry[]) => {
    setList(next);
    onChange(next);
  };
  const patch = (i: number, p: Partial<SymbolEntry>) =>
    update(list.map((s, j) => (j === i ? { ...s, ...p } : s)));
  // Live-value lookup by symbol name (simulation inputs are uppercased).
  const liveMetaOf = (name: string): SimInputMeta | null => {
    const key = String(name || '').trim().toUpperCase();
    return (liveInputMeta || []).find((m) => m.name === key) || null;
  };
  const th = { padding: '6px 8px', textAlign: 'left' as const, fontSize: 12, color: 'var(--muted)' };
  const inp: React.CSSProperties = {
    width: '100%', padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border)',
    background: 'var(--panel)', color: 'var(--ink)', fontSize: 13.5, minWidth: 0,
  };
  const head = (
    <div className="dialog-head">
          <h2>
            <span style={{ fontWeight: 800 }}>I/O</span> {tr('symbols')}
            {diagramTitle ? <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}> — {diagramTitle}</span> : null}
          </h2>
          <span style={{ flex: 1 }} />
          <select
            className="btn small"
            aria-label={lang === 'es' ? 'Fabricante PLC' : 'PLC vendor'}
            value={vendor}
            onChange={(e) => changeVendor(e.target.value as PlcVendor)}
          >
            <option value="siemens">Siemens</option>
            <option value="beckhoff">Beckhoff</option>
            <option value="omron">Omron</option>
            <option value="schneider">Schneider</option>
          </select>
          <select
            className="btn small"
            aria-label={lang === 'es' ? 'Formato' : 'Format'}
            value={format}
            onChange={(e) => setFormat(e.target.value as PlcFormat)}
          >
            {PLC_FORMATS[vendor].map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn small"
            onClick={() => importRef.current?.click()}
            title={lang === 'es' ? 'Importar tabla de símbolos del PLC' : 'Import PLC symbol table'}
          >
            ⭱ {tr('importTable')}
          </button>
          <input
            ref={importRef}
            type="file"
            accept={acceptForFormat(format)}
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const res =
                format === 'xlsx'
                  ? await parsePlcXlsx(await f.arrayBuffer())
                  : format === 'xml'
                    ? parsePlcXml(await f.text())
                    : parsePlcCsv(await f.text());
              const existing = new Set(list.map((s) => s.name.toLowerCase()));
              const added = res.entries.filter((en) => !existing.has(en.name.toLowerCase()));
              if (added.length) update([...list, ...added]);
              setImportMsg(
                (lang === 'es' ? `Importados ${added.length} símbolos` : `Imported ${added.length} symbols`) +
                  ` (${f.name})`,
              );
            }}
          />
          {onExportSymbols && (
            <button
              type="button"
              className="btn small"
              onClick={() => onExportSymbols(vendor, format)}
              title={lang === 'es' ? 'Exportar tabla de símbolos al PLC' : 'Export symbol table to PLC'}
            >
              ⭳ {tr('exportTable')}
            </button>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() => update([...list, { name: '', description: '', address: '', kind: 'input' }])}
          >
            ＋
          </button>
          {detectedEntries && detectedEntries.length > 0 && (
            <button
              type="button"
              className="btn small add-detected-btn"
              onClick={() => {
                const have = new Set(list.map((s) => s.name.toLowerCase()));
                const added = detectedEntries.filter((e) => !have.has(e.name.toLowerCase()));
                if (added.length) update([...list, ...added]);
              }}
              title={
                lang === 'es'
                  ? 'Añadir las entradas detectadas en el GRAFCET como símbolos'
                  : 'Add the inputs detected in the GRAFCET as symbols'
              }
            >
              ⤓ {tr('addDetected')} ({detectedEntries.length})
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
  );
  const body = (
    <div style={{ padding: '12px 18px 20px', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={th}>{lang === 'es' ? 'Tipo' : 'Kind'}</th>
                <th style={th}>{lang === 'es' ? 'Nombre' : 'Name'}</th>
                <th style={th}>{lang === 'es' ? 'Descripción' : 'Description'}</th>
                <th style={th}>{lang === 'es' ? 'Dirección' : 'Address'}</th>
                <th style={{ ...th, width: 104 }}>{tr('liveValue')}</th>
              <th style={{ ...th, width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {list.map((s, i) => (
                <tr key={i}>
                  <td style={{ padding: 4 }}>
                    <select style={inp} value={s.kind} onChange={(e) => patch(i, { kind: e.target.value as SymbolKind })}>
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABELS[k][lang]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ padding: 4 }}>
                    <input style={inp} value={s.name} onChange={(e) => patch(i, { name: e.target.value })} placeholder="PP1" />
                  </td>
                  <td style={{ padding: 4 }}>
                    <input style={inp} value={s.description} onChange={(e) => patch(i, { description: e.target.value })} />
                  </td>
                  <td style={{ padding: 4 }}>
                    <input style={inp} value={s.address} onChange={(e) => patch(i, { address: e.target.value })} placeholder="%E0.0" />
                    {(usageCounts?.[s.name.trim().toUpperCase()] ?? 0) > 0 && (
                      <span
                        className="muted"
                        title={tr('whereUsed')}
                        style={{ fontSize: 11.5, marginLeft: 6, whiteSpace: 'nowrap' }}
                      >
                        ×{usageCounts![s.name.trim().toUpperCase()]}
                      </span>
                    )}
                  </td>
                  <td style={{ padding: 4 }}>
                    {simulating && liveMetaOf(s.name) ? (
                      liveMetaOf(s.name)!.numeric ? (
                        <input
                          className="sim-input-num"
                          type="number"
                          value={(liveInputs || {})[liveMetaOf(s.name)!.name] ?? 0}
                          onChange={(e) =>
                            onSetLiveInput?.(liveMetaOf(s.name)!.name, Number(e.target.value) || 0)
                          }
                        />
                      ) : (
                        <span className="sim-live-cell">
                          <button
                            type="button"
                            className={`btn sim-toggle${(liveInputs || {})[liveMetaOf(s.name)!.name] ? ' active' : ''}`}
                            onClick={() => {
                              const m = liveMetaOf(s.name)!;
                              onSetLiveInput?.(m.name, (liveInputs || {})[m.name] ? 0 : 1);
                            }}
                            title={s.name}
                          >
                            {((liveInputs || {})[liveMetaOf(s.name)!.name] ?? 0) !== 0 ? '1' : '0'}
                          </button>
                          <button
                            type="button"
                            className="btn sim-pulse"
                            title={tr('simPulsador')}
                            onPointerDown={() => onPulseLiveInput?.(liveMetaOf(s.name)!.name, true)}
                            onPointerUp={() => onPulseLiveInput?.(liveMetaOf(s.name)!.name, false)}
                            onPointerLeave={() => onPulseLiveInput?.(liveMetaOf(s.name)!.name, false)}
                          >
                            ⎋
                          </button>
                        </span>
                      )
                    ) : (
                      <span className="muted sim-live-dash">—</span>
                    )}
                  </td>
                  <td style={{ padding: 4 }}>
                    <button type="button" className="icon-btn danger" onClick={() => update(list.filter((_, j) => j !== i))}>
                      🗑
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
            Ctrl+Space — {lang === 'es' ? 'insertar símbolo en el elemento seleccionado' : 'insert symbol into the selected item'}
          </p>
          {importMsg && (
            <p style={{ fontSize: 12.5, marginTop: 4, color: 'var(--green)', fontWeight: 600 }}>✓ {importMsg}</p>
          )}
        </div>
  );
  if (docked) return <div className="symbols-dock-body">{head}{body}</div>;
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width: 'min(860px, 100%)' }}>{head}{body}</div>
    </div>
  );
}

// ---- Ctrl+Space picker --------------------------------------------------------

export type PickerField = 'label' | 'comment' | 'condition';

interface PickerProps {
  symbols: SymbolEntry[];
  nodeType: string;
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onPick: (sym: SymbolEntry, field: PickerField) => void;
  onClose: () => void;
}

export function SymbolsPicker({ symbols, nodeType, lang, tr, onPick, onClose }: PickerProps) {
  const [query, setQuery] = useState('');
  const isTransition = nodeType.startsWith('transition') || nodeType === 'startTransition' || nodeType === 'pitTransition';
  const [field, setField] = useState<PickerField>(isTransition ? 'comment' : 'label');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = symbols.filter((s) => s.name.trim());
    if (!q) return base;
    return base.filter((s) => `${s.name} ${s.description} ${s.address}`.toLowerCase().includes(q));
  }, [symbols, query]);

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width: 'min(520px, 100%)' }}>
        <div className="dialog-head">
          <h2>
            <span style={{ fontWeight: 800 }}>I/O</span> {tr('symbols')}
          </h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
        <div style={{ padding: '14px 18px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isTransition && (
            <div className="segmented">
              <button type="button" className={field === 'comment' ? 'active' : ''} onClick={() => setField('comment')}>
                {tr('commentPh')}
              </button>
              <button type="button" className={field === 'condition' ? 'active' : ''} onClick={() => setField('condition')}>
                {tr('conditionPh')}
              </button>
            </div>
          )}
          <input
            className="search-input"
            autoFocus
            value={query}
            placeholder={tr('search')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered[0]) onPick(filtered[0], field);
              if (e.key === 'Escape') onClose();
            }}
          />
          <div style={{ maxHeight: '46vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {filtered.length === 0 && <p className="muted">{tr('noConnections')}</p>}
            {filtered.map((s, i) => (
              <button
                key={`${s.name}-${i}`}
                type="button"
                className="conn-row"
                onClick={() => onPick(s, field)}
                style={{ justifyContent: 'space-between' }}
              >
                <span>
                  <strong>{s.name}</strong>
                  {s.description ? <span className="muted"> · {s.description}</span> : null}
                </span>
                <span className="muted">
                  {KIND_LABELS[s.kind][lang]} {s.address ? `· ${s.address}` : ''}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
