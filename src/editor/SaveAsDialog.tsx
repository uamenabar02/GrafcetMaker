import React, { useState } from 'react';
import type { DictKey } from '../domain/i18n';

interface Props {
  initialTitle: string;
  folders: string[];
  currentFolder: string;
  canPickFile: boolean;
  tr: (k: DictKey) => string;
  lang: 'es' | 'en';
  onConfirm: (title: string, folder: string) => void;
  onConfirmPath: (path: string) => void;
  onPickFile: () => Promise<string | null>;
  onClose: () => void;
}

export default function SaveAsDialog(p: Props) {
  const [title, setTitle] = useState(p.initialTitle);
  const [folder, setFolder] = useState(p.currentFolder || '');
  const [newFolder, setNewFolder] = useState('');
  const creatingFolder = folder === '__new__';

  const confirm = () => {
    const t = title.trim();
    if (!t) return;
    const f = creatingFolder
      ? newFolder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      : folder;
    p.onConfirm(t, f);
  };

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="dialog" style={{ width: 'min(480px, 100%)' }}>
        <div className="dialog-head">
          <h2>💾 {p.tr('saveAs')}</h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={p.onClose} aria-label={p.tr('close')}>
            ✕
          </button>
        </div>
        <div style={{ padding: '16px 18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="field">
            <span>{p.tr('tbTitle')}</span>
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') confirm();
                if (e.key === 'Escape') p.onClose();
              }}
              style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--ink)', fontSize: 15 }}
            />
          </label>
          <label className="field">
            <span>📁 {p.tr('folder')}</span>
            <select
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--ink)', fontSize: 15 }}
            >
              <option value="">{p.lang === 'es' ? 'Raíz' : 'Root'}</option>
              {p.folders
                .filter((f) => f !== '')
                .map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              <option value="__new__">＋ {p.lang === 'es' ? 'Nueva carpeta…' : 'New folder…'}</option>
            </select>
          </label>
          {creatingFolder && (
            <input
              autoFocus
              value={newFolder}
              placeholder={p.lang === 'es' ? 'Nombre de la carpeta' : 'Folder name'}
              onChange={(e) => setNewFolder(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
              style={{ padding: '9px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--ink)', fontSize: 15 }}
            />
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            {p.canPickFile && (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const path = await p.onPickFile();
                  if (path) p.onConfirmPath(path);
                }}
              >
                🗀 {p.lang === 'es' ? 'Archivo…' : 'File…'}
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button type="button" className="btn" onClick={p.onClose}>
              {p.tr('cancel')}
            </button>
            <button type="button" className="btn-primary" disabled={!title.trim()} onClick={confirm}>
              💾 {p.tr('save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
