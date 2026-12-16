import React, { useMemo, useState } from 'react';
import type { DictKey } from '../domain/i18n';

interface Props {
  nodes: any[];
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onApply: (search: string, replace: string) => number;
  onRenumber: () => void;
  onClose: () => void;
}

export default function FindReplaceDialog({ nodes, lang, tr, onApply, onRenumber, onClose }: Props) {
  const [search, setSearch] = useState('');
  const [replace, setReplace] = useState('');
  const matches = useMemo(() => {
    if (!search.trim()) return [];
    const q = search;
    return nodes.filter(
      (n) =>
        String(n.data?.label || '').includes(q) || String(n.data?.comment || '').includes(q),
    );
  }, [nodes, search]);

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width: 'min(520px, 100%)' }}>
        <div className="dialog-head">
          <h2>🔎 {tr('findReplace')}</h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
        <div style={{ padding: '16px 18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="field">
            <span>{lang === 'es' ? 'Buscar en etiquetas/comentarios' : 'Search in labels/comments'}</span>
            <input
              autoFocus
              value={search}
              placeholder="PP1"
              onChange={(e) => setSearch(e.target.value)}
              style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--ink)', fontSize: 15 }}
            />
          </label>
          <label className="field">
            <span>{lang === 'es' ? 'Reemplazar por' : 'Replace with'}</span>
            <input
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches.length) {
                  onApply(search, replace);
                  onClose();
                }
              }}
              style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--ink)', fontSize: 15 }}
            />
          </label>
          <div className="muted" style={{ fontSize: 13 }}>
            {search.trim()
              ? `${matches.length} ${matches.length === 1 ? (lang === 'es' ? 'coincidencia' : 'match') : lang === 'es' ? 'coincidencias' : 'matches'}`
              : ''}
          </div>
          {matches.slice(0, 12).map((n) => (
            <div key={n.id} className="muted" style={{ fontSize: 12.5 }}>
              · {n.type} “{n.data?.comment || n.data?.label || ''}”
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={!matches.length}
              onClick={() => {
                onApply(search, replace);
                onClose();
              }}
            >
              {lang === 'es' ? 'Reemplazar todo' : 'Replace all'} ({matches.length})
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onRenumber();
                onClose();
              }}
            >
              🔢 {lang === 'es' ? 'Renumerar etapas (0, 10, 20…)' : 'Renumber steps (0, 10, 20…)'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
