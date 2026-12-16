import React, { useMemo } from 'react';
import { VersionEntry } from '../domain/model';
import { renderSvg } from '../export/renderSvg';
import type { DictKey } from '../domain/i18n';

interface Props {
  title: string;
  entries: VersionEntry[];
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onRestore: (entry: VersionEntry) => void;
  onClose: () => void;
}

export default function HistoryDialog({ title, entries, lang, tr, onRestore, onClose }: Props) {
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(lang === 'es' ? 'es-ES' : 'en-GB');
  };
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width: 'min(760px, 100%)' }}>
        <div className="dialog-head">
          <h2>🕘 {tr('history')} — {title}</h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
        <div style={{ padding: '14px 18px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {entries.length === 0 && <p className="muted">{tr('noConnections')}</p>}
          {entries.map((entry, i) => (
            <HistoryRow key={`${entry.at}-${i}`} entry={entry} date={fmt(entry.at)} tr={tr} onRestore={() => onRestore(entry)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function HistoryRow({ entry, date, tr, onRestore }: { entry: VersionEntry; date: string; tr: (k: DictKey) => string; onRestore: () => void }) {
  const src = useMemo(
    () =>
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(renderSvg(entry.file, { forThumbnail: true, padding: 24, widthPx: 320 })),
    [entry.file],
  );
  return (
    <div className="lib-card" style={{ flexDirection: 'row', alignItems: 'center' }}>
      <div style={{ width: 150, height: 86, background: '#fff', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        <img className="lib-thumb" src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
      <div style={{ padding: '10px 12px', flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <strong>{date}</strong>
        <span className="muted" style={{ fontSize: 12.5 }}>
          {(entry.file.nodes || []).length} · {(entry.file.edges || []).length}
        </span>
      </div>
      <div style={{ padding: '0 12px' }}>
        <button type="button" className="btn small" onClick={onRestore}>
          ↩ {tr('restore')}
        </button>
      </div>
    </div>
  );
}
