import React, { useMemo, useState } from 'react';
import { ExportSettings, GrafcetFile, defaultExportSettings } from '../domain/model';
import { pdfTileCount, pngPixelSize, runExport } from '../export/exporters';
import { renderSvg } from '../export/renderSvg';
import type { DictKey } from '../domain/i18n';

interface Props {
  file: GrafcetFile;
  selectionFile?: GrafcetFile | null;
  selectionCount?: number;
  lang: 'es' | 'en';
  tr: (k: DictKey) => string;
  onClose: () => void;
  onSettingsChange?: (s: ExportSettings) => void;
}

export default function ExportDialog({ file, selectionFile, selectionCount = 0, lang, tr, onClose, onSettingsChange }: Props) {
  const [selectionOnly, setSelectionOnly] = useState(false);
  const effectiveFile = selectionOnly && selectionFile ? selectionFile : file;
  const initial: ExportSettings = useMemo(() => {
    const s = file.meta?.exportSettings || defaultExportSettings();
    return {
      ...s,
      titleBlock: {
        ...s.titleBlock,
        title: s.titleBlock.title || file.meta?.title || '',
        filename: s.titleBlock.filename || '',
      },
    };
  }, [file]);
  const [s, setS] = useState<ExportSettings>(initial);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<ExportSettings>) => {
    const next = { ...s, ...p };
    setS(next);
    onSettingsChange?.(next);
  };
  const patchTb = (p: Partial<ExportSettings['titleBlock']>) =>
    patch({ titleBlock: { ...s.titleBlock, ...p } });

  const preview = useMemo(
    () =>
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(
        renderSvg(effectiveFile, {
          transparent: s.transparentBg,
          dotGrid: s.includeDotGrid,
          titleBlock: s.titleBlock,
          forThumbnail: true,
          widthPx: 900,
        }),
      ),
    [effectiveFile, s.transparentBg, s.includeDotGrid, s.titleBlock],
  );

  const badge = useMemo(() => {
    if (s.format === 'png') {
      const px = pngPixelSize(effectiveFile, s.scale);
      return `PNG · ${px.w} × ${px.h} px`;
    }
    if (s.format === 'pdf') {
      const paper = s.paperSize.toUpperCase();
      if (s.multipage) {
        const pages = pdfTileCount(effectiveFile, s);
        return `PDF · ${pages} ${lang === 'en' ? 'pages' : 'págs'} · ${paper} · ${s.scale}%`;
      }
      return `PDF · ${s.scale}% · ${paper} · ${tr(s.orientation === 'portrait' ? 'portrait' : 'landscape')}`;
    }
    return s.format.toUpperCase();
  }, [effectiveFile, s, tr, lang]);

  const doExport = async () => {
    setBusy(true);
    try {
      await runExport(effectiveFile, s);
    } catch (e) {
      console.error(e);
      alert(String(e));
    } finally {
      setBusy(false);
    }
  };

  const maxScale = s.format === 'png' ? 400 : 100;

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog export-dialog">
        <div className="dialog-head">
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ‹
          </button>
          <h2>{tr('exportTitle')}</h2>
          <span style={{ flex: 1 }} />
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('close')}>
            ✕
          </button>
        </div>
        <div className="export-body">
          <div className="export-controls">
            <label className="field">
              <span>{tr('format')}</span>
              <select value={s.format} onChange={(e) => patch({ format: e.target.value as any })}>
                <option value="png">PNG</option>
                <option value="svg">SVG</option>
                <option value="pdf">PDF</option>
                <option value="grafcetio">.grafcetio</option>
                <option value="plc" disabled>
                  .plcOpenXml — {tr('comingSoon')}
                </option>
              </select>
            </label>

            {(s.format === 'png' || s.format === 'pdf' || s.format === 'svg') && (
              <>
                <div className="field">
                  <span>
                    {tr('scale')} <em className="muted">{badge}</em>
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={maxScale}
                    step={5}
                    value={s.scale}
                    onChange={(e) => patch({ scale: Number(e.target.value) })}
                  />
                  <div className="scale-legend">
                    <span>10%</span>
                    <span>50%</span>
                    <span>{maxScale}%</span>
                  </div>
                </div>

                {s.format === 'pdf' && (
                  <>
                    <div className="field">
                      <span>{tr('paperSize')}</span>
                      <div className="segmented">
                        {(['a4', 'a3', 'a2'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            className={s.paperSize === p ? 'active' : ''}
                            onClick={() => patch({ paperSize: p })}
                          >
                            {p.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="field">
                      <span>{tr('orientation')}</span>
                      <div className="segmented">
                        <button type="button" className={s.orientation === 'portrait' ? 'active' : ''} onClick={() => patch({ orientation: 'portrait' })}>
                          {tr('portrait')}
                        </button>
                        <button type="button" className={s.orientation === 'landscape' ? 'active' : ''} onClick={() => patch({ orientation: 'landscape' })}>
                          {tr('landscape')}
                        </button>
                      </div>
                    </div>
                    <label className="ne-check">
                      <input type="checkbox" checked={!!s.multipage} onChange={(e) => patch({ multipage: e.target.checked })} />
                      {tr('multipage')}
                    </label>
                    {s.multipage && (
                      <div className="field">
                        <span>{tr('overlap')}</span>
                        <div className="segmented">
                          {[0, 10].map((mm) => (
                            <button
                              key={mm}
                              type="button"
                              className={(s.overlapMm ?? 10) === mm ? 'active' : ''}
                              onClick={() => patch({ overlapMm: mm })}
                            >
                              {mm} mm
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="field">
                  <span>{tr('advanced')}</span>
                  {selectionFile && selectionCount > 0 && (
                    <label className="ne-check">
                      <input type="checkbox" checked={selectionOnly} onChange={(e) => setSelectionOnly(e.target.checked)} />
                      {tr('exportSelection')} ({selectionCount})
                    </label>
                  )}
                  <label className="ne-check">
                    <input type="checkbox" checked={s.transparentBg} onChange={(e) => patch({ transparentBg: e.target.checked })} />
                    {tr('transparentBg')}
                  </label>
                  <label className="ne-check">
                    <input type="checkbox" checked={s.includeDotGrid} onChange={(e) => patch({ includeDotGrid: e.target.checked })} />
                    {tr('printGrid')}
                  </label>
                  <label className="ne-check">
                    <input type="checkbox" checked={s.titleBlock.enabled} onChange={(e) => patchTb({ enabled: e.target.checked })} />
                    {tr('titleBlock')}
                  </label>
                </div>

                {s.titleBlock.enabled && (
                  <div className="tb-grid">
                    <label>
                      {tr('tbTitle')}
                      <input value={s.titleBlock.title} onChange={(e) => patchTb({ title: e.target.value })} />
                    </label>
                    <label>
                      {tr('tbProject')}
                      <input value={s.titleBlock.project} onChange={(e) => patchTb({ project: e.target.value })} />
                    </label>
                    <label>
                      {tr('tbCreator')}
                      <input value={s.titleBlock.creator} onChange={(e) => patchTb({ creator: e.target.value })} />
                    </label>
                    <label>
                      {tr('tbCompany')}
                      <input value={s.titleBlock.company} onChange={(e) => patchTb({ company: e.target.value })} />
                    </label>
                    <label>
                      {tr('tbDate')}
                      <input type="date" value={s.titleBlock.date} onChange={(e) => patchTb({ date: e.target.value })} />
                    </label>
                    <label>
                      {tr('tbFilename')}
                      <input value={s.titleBlock.filename} onChange={(e) => patchTb({ filename: e.target.value })} />
                    </label>
                  </div>
                )}
              </>
            )}

            <button type="button" className="btn-primary big" disabled={busy} onClick={doExport}>
              ⭳ {s.format.toUpperCase()} {tr('download')}
            </button>
          </div>
          <div className="export-preview">
            <div className="preview-frame">
              <img src={preview} alt="preview" />
            </div>
            <span className="preview-badge">{badge}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
