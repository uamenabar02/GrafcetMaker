import React, { useMemo, useRef, useState } from 'react';
import { DiagramRecord } from '../domain/model';
import type { TrashEntry } from '../storage/repository';
import { renderSvg } from '../export/renderSvg';
import type { DictKey } from '../domain/i18n';

interface Props {
  records: DiagramRecord[];
  currentId: string;
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  storageLabel: string;
  folders: string[];
  folderFilter: string | null;
  onFolderFilter: (f: string | null) => void;
  onOpen: (rec: DiagramRecord) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onDuplicate: (rec: DiagramRecord) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (rec: DiagramRecord) => void;
  onOpenHistory: (rec: DiagramRecord) => void;
  onOpenSymbols: () => void;
  onBatchExport: () => void;
  trashEntries?: TrashEntry[];
  onRestoreTrash?: (e: TrashEntry) => void;
  onPurgeTrash?: (e: TrashEntry) => void;
  onBackup?: () => void;
  onImportFile: (f: File) => void;
  onChooseFolder: () => void;
  onClose: () => void;
}

function Thumb({ rec }: { rec: DiagramRecord }) {
  const src = useMemo(
    () =>
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(renderSvg(rec.file, { forThumbnail: true, padding: 24 })),
    [rec.file],
  );
  return <img className="lib-thumb" src={src} alt={rec.title} />;
}

function haystack(rec: DiagramRecord): string {
  const parts: string[] = [rec.title, ...(rec.tags || [])];
  for (const n of rec.file.nodes || []) {
    parts.push(String(n.type), String(n.data?.label || ''), String(n.data?.comment || ''));
  }
  return parts.join(' ').toLowerCase();
}

export default function LibraryDialog(p: Props) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return p.records.filter((r) => {
      if (p.folderFilter !== null && (r.folder || '') !== p.folderFilter) return false;
      if (!q) return true;
      return haystack(r).includes(q);
    });
  }, [p.records, query, p.folderFilter]);

  const commitRename = (id: string) => {
    if (editTitle.trim()) p.onRename(id, editTitle.trim());
    setEditing(null);
  };

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="dialog library-dialog">
        <div className="dialog-head">
          <h2>◈ {p.tr('library')}</h2>
          <span className="muted storage-note">
            {p.tr('folder')}: {p.storageLabel}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={p.onOpenSymbols} title={p.tr('symbols')}>
            <strong>I/O</strong> <span className="btn-text">{p.tr('symbols')}</span>
          </button>
          <button type="button" className="btn" onClick={p.onChooseFolder}>
            ⇪ {p.tr('chooseFolder')}
          </button>
          <button type="button" className="icon-btn" onClick={p.onClose} aria-label={p.tr('close')}>
            ✕
          </button>
        </div>

        <div className="library-toolbar">
          <button type="button" className="btn-primary" onClick={p.onNew}>
            ＋ {p.tr('new')}
          </button>
          <button type="button" className="btn dashed" onClick={() => fileRef.current?.click()}>
            ⭱ {p.tr('importFile')}
            <small>{p.tr('dropHint')}</small>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".grafcetio,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) p.onImportFile(f);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn" onClick={p.onBatchExport} title={p.tr('batchExport')}>
            ⭳ <span className="btn-text">{p.tr('batchExport')}</span>
          </button>
          {p.onBackup && (
            <button type="button" className="btn" onClick={p.onBackup} title={p.tr('backupZip')}>
              💾 <span className="btn-text">{p.tr('backupZip')}</span>
            </button>
          )}
          <button
            type="button"
            className={`btn ${showTrash ? 'primary' : ''}`}
            onClick={() => setShowTrash(!showTrash)}
            title={p.tr('trash')}
          >
            🗑 <span className="btn-text">{p.tr('trash')}</span>
            {(p.trashEntries?.length ?? 0) > 0 ? ` (${p.trashEntries!.length})` : ''}
          </button>
          <input
            className="search-input"
            value={query}
            placeholder={p.tr('search')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {p.folders.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 18px 4px' }}>
            <button
              type="button"
              className={`btn small ${p.folderFilter === null ? 'primary' : ''}`}
              onClick={() => p.onFolderFilter(null)}
            >
              {p.lang === 'es' ? 'Todas' : 'All'}
            </button>
            {p.folders.map((f) => (
              <button
                key={f || '__root__'}
                type="button"
                className={`btn small ${p.folderFilter === f ? 'primary' : ''}`}
                onClick={() => p.onFolderFilter(f)}
              >
                📁 {f || (p.lang === 'es' ? 'Raíz' : 'Root')}
              </button>
            ))}
          </div>
        )}

        {showTrash ? (
          <div className="trash-list">
            {(p.trashEntries?.length ?? 0) === 0 ? (
              <p className="muted" style={{ padding: '24px 4px' }}>
                {p.tr('trashEmpty')}
              </p>
            ) : (
              p.trashEntries!.map((e, i) => (
                <div className="trash-row" key={`${e.path}-${i}`}>
                  <span className="trash-name">{e.name}</span>
                  <button type="button" className="btn small" onClick={() => p.onRestoreTrash?.(e)}>
                    ↩ {p.tr('restore')}
                  </button>
                  <button type="button" className="btn small danger" onClick={() => p.onPurgeTrash?.(e)}>
                    ✕ {p.tr('deleteForever')}
                  </button>
                </div>
              ))
            )}
          </div>
        ) : filtered.length === 0 ? (
          <p className="muted" style={{ padding: '24px 4px' }}>
            {p.tr('noDiagrams')}
          </p>
        ) : (
          <div className="library-grid">
            {filtered.map((rec) => (
              <article key={rec.id} className={`lib-card ${rec.id === p.currentId ? 'current' : ''}`}>
                <button type="button" className="lib-open" onClick={() => p.onOpen(rec)} title={rec.title}>
                  <Thumb rec={rec} />
                </button>
                <div className="lib-meta">
                  {editing === rec.id ? (
                    <input
                      className="lib-rename"
                      autoFocus
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      onBlur={() => commitRename(rec.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(rec.id);
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="lib-title"
                      onClick={() => {
                        setEditing(rec.id);
                        setEditTitle(rec.title);
                      }}
                      title={p.tr('rename')}
                    >
                      {rec.file.meta?.pinned ? '📌 ' : ''}
                      {rec.title} ✎
                    </button>
                  )}
                  <span className="muted lib-date">
                    {p.tr('modified')}: {new Date(rec.updatedAt).toLocaleString()}
                    {rec.folder ? ` · 📁 ${rec.folder}` : ''}
                  </span>
                  {(rec.tags || []).length > 0 && (
                    <span className="lib-tags">
                      {rec.tags.map((t) => (
                        <em key={t}>{t}</em>
                      ))}
                    </span>
                  )}
                </div>
                <div className="lib-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    title={p.tr('pin')}
                    style={{ opacity: rec.file.meta?.pinned ? 1 : 0.45 }}
                    onClick={() => p.onTogglePin(rec)}
                  >
                    📌
                  </button>
                  <button type="button" className="icon-btn" title={p.tr('history')} onClick={() => p.onOpenHistory(rec)}>
                    🕘
                  </button>
                  <button type="button" className="icon-btn" title={p.tr('duplicate')} onClick={() => p.onDuplicate(rec)}>
                    ⧉
                  </button>
                  {confirmDelete === rec.id ? (
                    <button type="button" className="btn danger small" onClick={() => { p.onDelete(rec.id); setConfirmDelete(null); }}>
                      {p.tr('yes')} 🗑
                    </button>
                  ) : (
                    <button type="button" className="icon-btn danger" title={p.tr('delete')} onClick={() => setConfirmDelete(rec.id)}>
                      🗑
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
