import React, { useState } from 'react';
import { ExportSettings, defaultExportSettings } from '../domain/model';
import type { DictKey } from '../domain/i18n';

interface Props {
  count: number;
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onRun: (s: ExportSettings) => void;
  onClose: () => void;
}

export default function BatchExportDialog({ count, lang, tr, onRun, onClose }: Props) {
  const [format, setFormat] = useState<ExportSettings['format']>('pdf');
  const [paperSize, setPaperSize] = useState<ExportSettings['paperSize']>('a4');
  const [orientation, setOrientation] = useState<ExportSettings['orientation']>('portrait');
  const [multipage, setMultipage] = useState(false);
  const [overlapMm, setOverlapMm] = useState(10);

  const run = () => {
    const base = defaultExportSettings();
    onRun({
      ...base,
      format,
      paperSize,
      orientation,
      multipage,
      overlapMm,
      scale: 100,
    });
  };

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width: 'min(480px, 100%)' }}>
        <div className="dialog-head">
          <h2>⭳ {tr('batchExport')} ({count})</h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
        <div style={{ padding: '16px 18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label className="field">
            <span>{tr('format')}</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportSettings['format'])}>
              <option value="pdf">PDF</option>
              <option value="png">PNG</option>
              <option value="svg">SVG</option>
              <option value="grafcetio">.grafcetio</option>
            </select>
          </label>
          {format === 'pdf' && (
            <>
              <div className="field">
                <span>{tr('paperSize')}</span>
                <div className="segmented">
                  {(['a4', 'a3', 'a2'] as const).map((p) => (
                    <button key={p} type="button" className={paperSize === p ? 'active' : ''} onClick={() => setPaperSize(p)}>
                      {p.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span>{tr('orientation')}</span>
                <div className="segmented">
                  <button type="button" className={orientation === 'portrait' ? 'active' : ''} onClick={() => setOrientation('portrait')}>
                    {tr('portrait')}
                  </button>
                  <button type="button" className={orientation === 'landscape' ? 'active' : ''} onClick={() => setOrientation('landscape')}>
                    {tr('landscape')}
                  </button>
                </div>
              </div>
              <label className="ne-check">
                <input type="checkbox" checked={multipage} onChange={(e) => setMultipage(e.target.checked)} />
                {tr('multipage')}
              </label>
              {multipage && (
                <div className="field">
                  <span>{tr('overlap')}</span>
                  <div className="segmented">
                    {[0, 10].map((mm) => (
                      <button key={mm} type="button" className={overlapMm === mm ? 'active' : ''} onClick={() => setOverlapMm(mm)}>
                        {mm} mm
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>
              {tr('cancel')}
            </button>
            <button type="button" className="btn-primary" onClick={run} disabled={count === 0}>
              ⭳ {tr('export')} ({count})
            </button>
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
            {lang === 'es'
              ? 'En escritorio se escriben en la carpeta que elijas; en el navegador se descargan una a una.'
              : 'On desktop they are written to the folder you choose; in the browser they download one by one.'}
          </p>
        </div>
      </div>
    </div>
  );
}
