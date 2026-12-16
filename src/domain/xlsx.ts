import { SymbolEntry } from './model';
import { entriesFromGrid, type CsvImportResult } from './csvImport';
import { storeZip } from './zip';

// Minimal OOXML (.xlsx) support for Siemens TIA Portal PLC tag-table exports:
// ZIP reader (store + deflate via DecompressionStream), tolerant XML text
// extraction (namespace-prefix agnostic), shared/inline strings, sparse cells.
// And a writer producing a TIA-shaped workbook (PLC Tags + TagTable Properties).

// ---- ZIP reading ------------------------------------------------------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZipEntries(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const dec = new TextDecoder();
  let eocd = -1;
  const min = Math.max(0, data.length - 22 - 65536);
  for (let i = data.length - 22; i >= min; i--) {
    if (view.getUint8(i) === 0x50 && view.getUint8(i + 1) === 0x4b && view.getUint8(i + 2) === 0x05 && view.getUint8(i + 3) === 0x06) {
      eocd = i;
      break;
    }
  }
  const out = new Map<string, Uint8Array>();
  if (eocd < 0) return out;
  const count = view.getUint16(eocd + 10, true);
  let off = view.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    if (off + 46 > data.length || view.getUint32(off, true) !== 0x02014b50) break;
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localOff = view.getUint32(off + 42, true);
    const name = dec.decode(data.subarray(off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;
    if (localOff + 30 > data.length || view.getUint32(localOff, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const comp = data.subarray(start, start + compSize);
    try {
      out.set(name, method === 0 ? comp.slice() : method === 8 ? await inflateRaw(comp) : comp.slice());
    } catch {
      // unreadable entry: skip it
    }
  }
  return out;
}

// ---- XML text extraction -----------------------------------------------------

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function innerTexts(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${tag}>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(decodeXml(m[1].replace(/<[^>]+>/g, '')));
  return out;
}

export function parseSharedStrings(xml: string): string[] {
  const blocks: string[] = [];
  const re = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) blocks.push(innerTexts(m[1], 't').join(''));
  return blocks;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseSheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const inner = rm[1];
    const row: string[] = [];
    const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(inner))) {
      const attrs = cm[1] || '';
      const content = cm[2] || '';
      const ref = /\br\s*=\s*"([^"]+)"/.exec(attrs)?.[1] || '';
      const type = /\bt\s*=\s*"([^"]+)"/.exec(attrs)?.[1] || '';
      const col = ref ? colIndex(ref.toUpperCase()) : row.length;
      while (row.length <= col) row.push('');
      let value = '';
      if (type === 'inlineStr' || /<(?:\w+:)?is\b/.test(content)) {
        value = innerTexts(content, 't').join('');
      } else {
        const vm = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(content);
        if (vm) {
          const raw = decodeXml(vm[1]);
          value = type === 's' ? (shared[parseInt(raw, 10)] ?? '') : raw;
        }
      }
      row[col] = value;
    }
    rows.push(row);
  }
  return rows;
}

function attrOf(tagAttrs: string, name: string): string {
  return new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tagAttrs)?.[1] || '';
}

interface SheetRef {
  name: string;
  target: string;
}

function parseWorkbookSheets(workbookXml: string, relsXml: string): SheetRef[] {
  const relTargets = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = relRe.exec(relsXml))) {
    const id = attrOf(m[1], 'Id');
    const target = attrOf(m[1], 'Target');
    if (id && target) relTargets.set(id, target);
  }
  const sheets: SheetRef[] = [];
  const sheetRe = /<(?:\w+:)?sheet\b([^>]*?)\/>/g;
  while ((m = sheetRe.exec(workbookXml))) {
    const name = attrOf(m[1], 'name');
    const rid = attrOf(m[1], 'r:id') || attrOf(m[1], 'id');
    const target = relTargets.get(rid) || '';
    if (name && target) sheets.push({ name, target });
  }
  return sheets;
}

function normalizePart(target: string): string {
  const t = target.replace(/^\//, '');
  return t.startsWith('xl/') ? t : `xl/${t}`;
}

export async function parsePlcXlsx(data: ArrayBuffer | Uint8Array): Promise<CsvImportResult> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const entries = await readZipEntries(bytes);
  const dec = new TextDecoder();
  const text = (name: string) => {
    const b = entries.get(name);
    return b ? dec.decode(b) : '';
  };
  const shared = parseSharedStrings(text('xl/sharedStrings.xml'));
  const sheets = parseWorkbookSheets(text('xl/workbook.xml'), text('xl/_rels/workbook.xml.rels'));
  const ordered = [
    ...sheets.filter((s) => /plc tags/i.test(s.name)),
    ...sheets.filter((s) => !/plc tags/i.test(s.name)),
  ];
  let fallback: string[][] | null = null;
  for (const sheet of ordered) {
    const grid = parseSheetRows(text(normalizePart(sheet.target)), shared);
    if (!grid.length) continue;
    if (!fallback) fallback = grid;
    const head = (grid[0] || []).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (head.includes('name') && (head.includes('logicaladdress') || head.includes('address')))
      return entriesFromGrid(grid[0], grid, 1);
  }
  if (fallback?.length) return entriesFromGrid(fallback[0], fallback, 1);
  return { entries: [], skipped: 0 };
}

// ---- Siemens (TIA) workbook writer -------------------------------------------

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function buildSiemensXlsx(symbols: SymbolEntry[]): Uint8Array<ArrayBuffer> {
  const header = ['Name', 'Path', 'Data Type', 'Logical Address', 'Comment', 'Hmi Visible', 'Hmi Accessible', 'Hmi Writeable', 'Typeobject ID', 'Version ID'];
  const rows: string[][] = [header];
  for (const s of symbols.filter((x) => x.name.trim())) {
    rows.push([s.name, 'Default tag table', (s.dataType || 'Bool').trim() || 'Bool', s.address || '', s.description || '', 'True', 'True', 'True', '', '']);
  }
  const sharedIndex = new Map<string, number>();
  const shared: string[] = [];
  const sIdx = (v: string) => {
    let i = sharedIndex.get(v);
    if (i == null) {
      i = shared.length;
      sharedIndex.set(v, i);
      shared.push(v);
    }
    return i;
  };
  const cellXml = (col: number, row: number, v: string) => {
    const ref = `${String.fromCharCode(65 + col)}${row}`;
    return `<x:c r="${ref}" s="0" t="s"><x:v>${sIdx(v)}</x:v></x:c>`;
  };
  const sheetRows = rows
    .map((r, ri) => `<x:row r="${ri + 1}">${r.map((v, ci) => cellXml(ci, ri + 1, v)).join('')}</x:row>`)
    .join('');
  const sheet1 = `<?xml version="1.0" encoding="utf-8"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${sheetRows}</x:sheetData></x:worksheet>`;
  const sheet2 =
    `<?xml version="1.0" encoding="utf-8"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>` +
    `<x:row r="1">${['Path', 'BelongsToUnit', 'Accessibility'].map((v, ci) => cellXml(ci, 1, v)).join('')}</x:row>` +
    `<x:row r="2">${['Default tag table', '', ''].map((v, ci) => cellXml(ci, 2, v)).join('')}</x:row>` +
    `</x:sheetData></x:worksheet>`;
  const sharedXml = `<?xml version="1.0" encoding="utf-8"?><x:sst uniqueCount="${shared.length}" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared
    .map((s) => `<x:si><x:t xml:space="preserve">${escXml(s)}</x:t></x:si>`)
    .join('')}</x:sst>`;
  const workbook = `<?xml version="1.0" encoding="utf-8"?><x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheets><x:sheet name="PLC Tags" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" /><x:sheet name="TagTable Properties" sheetId="2" r:id="rId2" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" /></x:sheets></x:workbook>`;
  const wbRels = `<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="/xl/styles.xml" Id="rId4" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml" Id="rId1" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml" Id="rId2" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="/xl/sharedStrings.xml" Id="rId3" /></Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml" /></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml" /><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /></Types>`;
  const styles = `<?xml version="1.0" encoding="utf-8"?><x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:numFmts count="0" /><x:fonts count="1"><x:font><x:sz val="11" /><x:name val="Calibri" /></x:font></x:fonts><x:fills count="2"><x:fill><x:patternFill patternType="none" /></x:fill><x:fill><x:patternFill patternType="gray125" /></x:fill></x:fills><x:borders count="1"><x:border><x:left /><x:right /><x:top /><x:bottom /><x:diagonal /></x:border></x:borders><x:cellStyleXfs count="1"><x:xf numFmtId="0" fontId="0" fillId="0" borderId="0" /></x:cellStyleXfs><x:cellXfs count="3"><x:xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1" /><x:xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"><x:alignment wrapText="1" /></x:xf><x:xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"><x:alignment wrapText="1" /></x:xf></x:cellXfs><x:cellStyles count="1"><x:cellStyle name="Normal" xfId="0" builtinId="0" /></x:cellStyles><x:dxfs count="0" /><x:tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16" /></x:styleSheet>`;
  const docProps = `<?xml version="1.0" encoding="utf-8"?><op:Properties xmlns:op="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><op:property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="TIA_Version"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">1.0</vt:lpwstr></op:property></op:Properties>`;
  const enc = new TextEncoder();
  const part = (name: string, xml: string) => ({ name, data: enc.encode('\ufeff' + xml) });
  return storeZip([
    part('[Content_Types].xml', contentTypes),
    part('_rels/.rels', rootRels),
    part('docProps/custom.xml', docProps),
    part('xl/workbook.xml', workbook),
    part('xl/_rels/workbook.xml.rels', wbRels),
    part('xl/sharedStrings.xml', sharedXml),
    part('xl/worksheets/sheet1.xml', sheet1),
    part('xl/worksheets/sheet2.xml', sheet2),
    part('xl/styles.xml', styles),
  ]);
}
