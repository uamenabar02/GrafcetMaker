import {
  ExportSettings,
  GrafcetFile,
  cleanFile,
  diagramBBox,
  slugify,
} from '../domain/model';
import { renderSvg, svgBBox } from './renderSvg';

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function baseName(file: GrafcetFile): string {
  return slugify(file.meta?.title || 'grafcet');
}

export function grafcetioBlob(file: GrafcetFile): Blob {
  return new Blob([JSON.stringify(cleanFile(file), null, 2)], { type: 'application/json' });
}

export function exportGrafcetio(file: GrafcetFile) {
  downloadBlob(grafcetioBlob(file), `${baseName(file)}.grafcetio`);
}

export function svgBlob(file: GrafcetFile, s: ExportSettings): Blob {
  const svg = renderSvg(file, {
    transparent: s.transparentBg,
    dotGrid: s.includeDotGrid,
    titleBlock: s.titleBlock,
  });
  return new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
}

export function exportSvg(file: GrafcetFile, s: ExportSettings) {
  downloadBlob(svgBlob(file, s), `${baseName(file)}.svg`);
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      resolve(img);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };
    img.onerror = () => reject(new Error('SVG rasterization failed'));
    img.src = url;
  });
}

/** Approximate grafcet.io's 100% PNG scale (their 1139-unit diagram → 2928px ≈ ×2.57). */
export const PNG_BASE_FACTOR = 2.57;

export async function rasterizeSvg(
  file: GrafcetFile,
  opts: { widthPx: number; transparent?: boolean; dotGrid?: boolean },
): Promise<Blob> {
  const bb = svgBBox(file);
  const heightPx = Math.max(1, Math.round((opts.widthPx * bb.h) / bb.w));
  const svg = renderSvg(file, {
    transparent: opts.transparent,
    dotGrid: opts.dotGrid,
    widthPx: opts.widthPx,
  });
  const img = await loadSvgImage(svg);
  const canvas = document.createElement('canvas');
  canvas.width = opts.widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  if (!opts.transparent) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
}

export async function pngBlob(file: GrafcetFile, s: ExportSettings): Promise<Blob> {
  const bb = svgBBox(file);
  const factor = PNG_BASE_FACTOR * (s.scale / 100);
  const widthPx = Math.max(50, Math.round(bb.w * factor));
  return rasterizeSvg(file, {
    widthPx,
    transparent: s.transparentBg,
    dotGrid: s.includeDotGrid,
  });
}

export async function exportPng(file: GrafcetFile, s: ExportSettings) {
  downloadBlob(await pngBlob(file, s), `${baseName(file)}.png`);
}

const PAPER_PT: Record<ExportSettings['paperSize'], { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  a3: { w: 1190.55, h: 1684.72 },
  a2: { w: 1683.78, h: 2383.94 },
};

export function computeTiles(
  contentW: number,
  contentH: number,
  tileW: number,
  tileH: number,
  overlapPt: number,
): { cols: number; rows: number; stepX: number; stepY: number } {
  const stepX = Math.max(1, tileW - overlapPt);
  const stepY = Math.max(1, tileH - overlapPt);
  const cols = contentW <= tileW ? 1 : 1 + Math.ceil((contentW - tileW) / stepX);
  const rows = contentH <= tileH ? 1 : 1 + Math.ceil((contentH - tileH) / stepY);
  return { cols, rows, stepX, stepY };
}

export function pdfTileCount(file: GrafcetFile, s: ExportSettings): number {
  if (!s.multipage) return 1;
  let { w: pw, h: ph } = PAPER_PT[s.paperSize];
  if (s.orientation === 'landscape') [pw, ph] = [ph, pw];
  const margin = 28.35;
  const tbH = s.titleBlock.enabled ? 92 : 0;
  const bb = diagramBBox(file.nodes || []);
  const ptPerUnit = s.scale / 100;
  const t = computeTiles(
    bb.w * ptPerUnit,
    bb.h * ptPerUnit,
    pw - margin * 2,
    ph - margin * 2 - tbH - 14,
    (((s.overlapMm ?? 10) / 25.4) * 72),
  );
  return t.cols * t.rows;
}

async function exportPdfRaster(file: GrafcetFile, s: ExportSettings): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  let { w: pw, h: ph } = PAPER_PT[s.paperSize];
  if (s.orientation === 'landscape') [pw, ph] = [ph, pw];
  const page = pdf.addPage([pw, ph]);
  const helv = await pdf.embedFont(StandardFonts.Helvetica);
  const helvB = await pdf.embedFont(StandardFonts.HelveticaBold);

  const margin = 28.35; // 10 mm
  const tbH = s.titleBlock.enabled ? 92 : 0;
  const availW = pw - margin * 2;
  const availH = ph - margin * 2 - tbH - 14;

  const bb = diagramBBox(file.nodes || []);
  const fitScale = Math.min(availW / bb.w, availH / bb.h);
  const drawScale = fitScale * (s.scale / 100);
  const imgWpt = bb.w * drawScale;
  const imgHpt = bb.h * drawScale;

  // Rasterise at 300 dpi of the drawn physical size (cap width for sanity).
  const ptPerUnit = s.scale / 100;
  const totalWpt = bb.w * ptPerUnit;
  const totalHpt = bb.h * ptPerUnit;
  const drawWpt = s.multipage ? totalWpt : imgWpt;
  const dpi = 300;
  const widthPx = Math.min(9000, Math.max(200, Math.round((drawWpt / 72) * dpi)));
  const pngBlob = await rasterizeSvg(file, {
    widthPx,
    transparent: false,
    dotGrid: s.includeDotGrid,
  });
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
  const img = await pdf.embedPng(pngBytes);

  if (s.multipage) {
    const overlapPt = (((s.overlapMm ?? 10) / 25.4) * 72);
    const tiles = computeTiles(totalWpt, totalHpt, availW, availH, overlapPt);
    const total = tiles.cols * tiles.rows;
    let pidx = 0;
    for (let r = 0; r < tiles.rows; r++) {
      for (let c = 0; c < tiles.cols; c++) {
        const pg = pidx === 0 ? page : pdf.addPage([pw, ph]);
        pg.drawImage(img, {
          x: margin - c * tiles.stepX,
          y: ph - (margin + r * tiles.stepY) - totalHpt,
          width: totalWpt,
          height: totalHpt,
        });
        const label = `Hoja ${pidx + 1} de ${total}`;
        pg.drawText(label, {
          x: (pw - helv.widthOfTextAtSize(label, 9)) / 2,
          y: 14,
          size: 9,
          font: helv,
          color: rgb(0.45, 0.47, 0.5),
        });
        pidx++;
      }
    }
  } else {
    const x = (pw - imgWpt) / 2;
    const topY = ph - margin;
    const yBottom = topY - imgHpt;
    page.drawImage(img, { x, y: Math.max(margin + tbH + 14, yBottom), width: imgWpt, height: imgHpt });
  }

  if (s.titleBlock.enabled) {
    const tb = s.titleBlock;
    const tbW = 300;
    const x0 = pw - margin - tbW;
    const y0 = margin;
    page.drawRectangle({ x: x0, y: y0, width: tbW, height: tbH, borderColor: rgb(0.08, 0.09, 0.1), borderWidth: 1.2 });
    const rows: Array<[string, string]> = [
      ['Title', tb.title],
      ['Project', tb.project],
      ['Creator', tb.creator],
      ['Date', tb.date],
      ['Company', tb.company],
      ['Drawing no.', tb.filename],
    ];
    rows.forEach(([k, v], i) => {
      const y = y0 + tbH - 18 - i * 14;
      page.drawText(`${k}: `, { x: x0 + 8, y, size: 9, font: helvB, color: rgb(0.08, 0.09, 0.1) });
      const kw = helvB.widthOfTextAtSize(`${k}: `, 9);
      page.drawText(String(v || '').slice(0, 60), { x: x0 + 8 + kw, y, size: 9, font: helv, color: rgb(0.08, 0.09, 0.1) });
      if (i > 0) page.drawLine({ start: { x: x0, y: y + 10 }, end: { x: x0 + tbW, y: y + 10 }, color: rgb(0.75, 0.77, 0.8), thickness: 0.6 });
    });
  }

  const bytes = await pdf.save();
  const byteCopy = new Uint8Array(bytes);
  return new Blob([byteCopy], { type: 'application/pdf' });
}

/** Vector PDF: converts the SVG rendering into native PDF drawing/text
 *  operators (selectable text, resolution-independent). Falls back to the
 *  300 dpi raster path if conversion fails on any glyph. */
async function exportPdfVector(file: GrafcetFile, s: ExportSettings): Promise<Blob | null> {
  try {
    const { jsPDF } = await import('jspdf');
    const { svg2pdf } = (await import('svg2pdf.js')) as any;
    let { w: pw, h: ph } = PAPER_PT[s.paperSize];
    if (s.orientation === 'landscape') [pw, ph] = [ph, pw];
    const pdf = new jsPDF({
      orientation: pw > ph ? 'landscape' : 'portrait',
      unit: 'pt',
      format: [pw, ph],
      compress: true,
    });
    const margin = 28.35; // 10 mm
    const tbH = s.titleBlock.enabled ? 92 : 0;
    const availW = pw - margin * 2;
    const availH = ph - margin * 2 - tbH - 14;
    const bb = diagramBBox(file.nodes || []);
    const fitScale = Math.min(availW / bb.w, availH / bb.h);
    const drawScale = fitScale * (s.scale / 100);
    const imgW = bb.w * drawScale;
    const imgH = bb.h * drawScale;
    const x = (pw - imgW) / 2;
    const y = margin + Math.max(0, (availH - imgH) / 2);

    const svgStr = renderSvg(file, { transparent: false, dotGrid: s.includeDotGrid });
    if (s.multipage) {
      const ptPerUnit = s.scale / 100;
      const totalW = bb.w * ptPerUnit;
      const totalH = bb.h * ptPerUnit;
      const overlapPt = (((s.overlapMm ?? 10) / 25.4) * 72);
      const tiles = computeTiles(totalW, totalH, availW, availH, overlapPt);
      const total = tiles.cols * tiles.rows;
      let pidx = 0;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.setTextColor(110, 112, 118);
      for (let r = 0; r < tiles.rows; r++) {
        for (let c = 0; c < tiles.cols; c++) {
          if (pidx > 0) pdf.addPage([pw, ph], pw > ph ? 'landscape' : 'portrait');
          const el = new DOMParser().parseFromString(svgStr, 'image/svg+xml').documentElement;
          await svg2pdf(el, pdf, {
            x: margin - c * tiles.stepX,
            y: margin - r * tiles.stepY,
            width: totalW,
            height: totalH,
          });
          pdf.text(`Hoja ${pidx + 1} de ${total}`, pw / 2, ph - 12, { align: 'center' } as any);
          pidx++;
        }
      }
      pdf.setPage(1);
    } else {
      const svgEl = new DOMParser().parseFromString(svgStr, 'image/svg+xml').documentElement;
      await svg2pdf(svgEl, pdf, { x, y, width: imgW, height: imgH });
    }

    if (s.titleBlock.enabled) {
      const tb = s.titleBlock;
      const tbW = 300;
      const x0 = pw - margin - tbW;
      const y0 = ph - margin - tbH;
      pdf.setDrawColor(20, 22, 26);
      pdf.setLineWidth(1.2);
      pdf.rect(x0, y0, tbW, tbH);
      const rows: Array<[string, string]> = [
        ['Title', tb.title],
        ['Project', tb.project],
        ['Creator', tb.creator],
        ['Date', tb.date],
        ['Company', tb.company],
        ['Drawing no.', tb.filename],
      ];
      rows.forEach(([k, v], i) => {
        const ty = y0 + 18 + i * 14;
        if (i > 0) {
          pdf.setDrawColor(190, 195, 205);
          pdf.setLineWidth(0.6);
          pdf.line(x0, ty - 10, x0 + tbW, ty - 10);
          pdf.setDrawColor(20, 22, 26);
        }
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9);
        pdf.text(`${k}:`, x0 + 8, ty);
        const kw = pdf.getTextWidth(`${k}: `);
        pdf.setFont('helvetica', 'normal');
        pdf.text(String(v || '').slice(0, 60), x0 + 8 + kw, ty);
      });
    }

    return pdf.output('blob') as unknown as Blob;
  } catch (e) {
    console.warn('Vector PDF failed, falling back to raster:', e);
    return null;
  }
}

export async function pdfBlob(file: GrafcetFile, s: ExportSettings): Promise<Blob> {
  const v = await exportPdfVector(file, s);
  if (v) return v;
  return exportPdfRaster(file, s);
}

export async function exportPdf(file: GrafcetFile, s: ExportSettings) {
  downloadBlob(await pdfBlob(file, s), `${baseName(file)}.pdf`);
}

export const exportExt = (format: ExportSettings['format']): string =>
  format === 'grafcetio' ? 'grafcetio' : format;

export async function exportToBlob(file: GrafcetFile, s: ExportSettings): Promise<Blob> {
  switch (s.format) {
    case 'png':
      return pngBlob(file, s);
    case 'svg':
      return svgBlob(file, s);
    case 'pdf':
      return pdfBlob(file, s);
    case 'grafcetio':
      return grafcetioBlob(file);
  }
}

export async function runExport(file: GrafcetFile, s: ExportSettings) {
  downloadBlob(await exportToBlob(file, s), `${baseName(file)}.${exportExt(s.format)}`);
}

/** Live pixel size shown in the export dialog for PNG at the chosen scale. */
export function pngPixelSize(file: GrafcetFile, scale: number): { w: number; h: number } {
  const bb = svgBBox(file);
  const f = PNG_BASE_FACTOR * (scale / 100);
  return { w: Math.round(bb.w * f), h: Math.round(bb.h * f) };
}
