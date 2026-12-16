import { SymbolEntry } from './model';
import { inferKind, type CsvImportResult } from './csvImport';

// Siemens TIA tag-table interchange formats accepted by TIA Portal import:
//  .sdf  — semicolon-delimited, all fields double-quoted (same 10 columns as XLSX)
//  .xml  — Simatic ML (SW.Tags.PlcTagTable / SW.Tags.PlcTag)
// NOTE: writers mirror the layouts of TIA-generated files; validate against a
// TIA-generated sample when re-importing into a project.

export type SiemensFmt = 'xlsx' | 'sdf' | 'xml';

export const SIEMENS_COLUMNS = [
  'Name',
  'Path',
  'Data Type',
  'Logical Address',
  'Comment',
  'Hmi Visible',
  'Hmi Accessible',
  'Hmi Writeable',
  'Typeobject ID',
  'Version ID',
];

const dataTypeOf = (s: SymbolEntry) => (s.dataType || 'Bool').trim() || 'Bool';

function siemensRows(symbols: SymbolEntry[]): string[][] {
  return symbols
    .filter((s) => s.name.trim())
    .map((s) => [s.name, 'Default tag table', dataTypeOf(s), s.address || '', s.description || '', 'True', 'True', 'True', '', '']);
}

const q = (f: string) => `"${f.replace(/"/g, '""')}"`;

export function buildSiemensSdf(symbols: SymbolEntry[]): string {
  const lines = [SIEMENS_COLUMNS.map(q).join(';')];
  for (const r of siemensRows(symbols)) lines.push(r.map(q).join(';'));
  return lines.join('\r\n') + '\r\n';
}

function escXmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escXmlAttr(s: string): string {
  return escXmlText(s).replace(/"/g, '&quot;');
}

export function buildSiemensXml(symbols: SymbolEntry[]): string {
  const tags = siemensRows(symbols)
    .map((r, i) => {
      const [name, , dataType, address, comment] = r;
      const attrs = [
        comment ? `          <Comment><CultureInfo Language="x-default" Value="${escXmlAttr(comment)}" /></Comment>` : '          <Comment />',
        `          <Datatype>${escXmlText(dataType)}</Datatype>`,
        '          <ExternalAccessible>true</ExternalAccessible>',
        '          <ExternalVisible>true</ExternalVisible>',
        '          <ExternalWritable>true</ExternalWritable>',
        `          <LogicalAddress>${escXmlText(address)}</LogicalAddress>`,
        `          <Name>${escXmlText(name)}</Name>`,
      ].join('\n');
      return `      <SW.Tags.PlcTag ID="${i + 1}" CompositionName="Tags">\n        <AttributeList>\n${attrs}\n        </AttributeList>\n      </SW.Tags.PlcTag>`;
    })
    .join('\n');
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Document>',
    '  <SW.Tags.PlcTagTable ID="0" CompositionName="TagTables">',
    '    <AttributeList>',
    '      <Name>Default tag table</Name>',
    '    </AttributeList>',
    '    <ObjectList>',
    tags,
    '    </ObjectList>',
    '  </SW.Tags.PlcTagTable>',
    '</Document>',
    '',
  ].join('\n');
}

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

/** Generic brand XML (Beckhoff/PLCopen-style variable lists): attribute form. */
export function buildBrandXml(symbols: SymbolEntry[]): string {
  const vars = symbols
    .filter((s) => s.name.trim())
    .map(
      (s) =>
        `  <Variable Name="${escXmlAttr(s.name)}" Type="${escXmlAttr(dataTypeOf(s))}" Address="${escXmlAttr(s.address || '')}" Comment="${escXmlAttr(s.description || '')}" />`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>\n<Variables>\n${vars}\n</Variables>\n`;
}

/** Tolerant Simatic-ML tag-table import: extracts PlcTag blocks regardless of exact schema flavour. */
export function parsePlcXml(text: string): CsvImportResult {
  const clean = text.replace(/^\uFEFF/, '');
  const blocks: string[] = [];
  const re = /<SW\.Tags\.PlcTag\b[^>]*>([\s\S]*?)<\/SW\.Tags\.PlcTag>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) blocks.push(m[1]);
  const entries: SymbolEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const field = (block: string, tag: string): string => {
    const mm = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
    return mm ? decodeXml(mm[1].replace(/<[^>]+>/g, '')).trim() : '';
  };
  for (const block of blocks) {
    const name = field(block, 'Name');
    if (!name) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    const address = field(block, 'LogicalAddress');
    const dataType = field(block, 'Datatype') || field(block, 'DataType');
    let description = '';
    const commentBlock = /<Comment\b[^>]*>([\s\S]*?)<\/Comment>/i.exec(block)?.[1] || '';
    const valueAttr = /Value\s*=\s*"([^"]*)"/.exec(commentBlock)?.[1];
    if (valueAttr) description = decodeXml(valueAttr).trim();
    else description = field(block, 'Comment');
    entries.push({ name, description, address, kind: inferKind(address, dataType), ...(dataType ? { dataType } : {}) });
  }
  if (!blocks.length) return parseGenericVariableXml(clean);
  return { entries, skipped };
}

/** Generic <Variable>/<Tag> lists (Beckhoff PLCopen-style, Schneider XML):
 *  attributes or child elements for name/type/address/comment, tolerant. */
function parseGenericVariableXml(text: string): CsvImportResult {
  const entries: SymbolEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const blockRe = /<(?:variable|Variable|tag|Tag)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:variable|Variable|tag|Tag)>)/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(text))) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const attr = (...names: string[]) => {
      for (const n of names) {
        const mm = new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
        if (mm) return decodeXml(mm[1]).trim();
      }
      return '';
    };
    const child = (...tags: string[]) => {
      for (const t of tags) {
        const mm = new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, 'i').exec(inner);
        if (mm) return decodeXml(mm[1].replace(/<[^>]+>/g, '')).trim();
      }
      return '';
    };
    const name = attr('name') || child('Name');
    if (!name) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    let dataType = attr('type', 'dataType', 'Datatype') || child('Type', 'DataType', 'Datatype');
    if (!dataType) {
      const dm = /<derived\b[^>]*\bname\s*=\s*"([^"]+)"/i.exec(inner);
      if (dm) dataType = decodeXml(dm[1]).trim();
    }
    const locAttr = /<location\b[^>]*\baddress\s*=\s*"([^"]+)"/i.exec(inner)?.[1];
    const address =
      attr('address', 'location', 'logicalAddress') || child('Address', 'LogicalAddress', 'Location') || (locAttr ? decodeXml(locAttr).trim() : '');
    const description = attr('comment', 'description') || child('Comment', 'Description');
    entries.push({ name, description, address, kind: inferKind(address, dataType), ...(dataType ? { dataType } : {}) });
  }
  return { entries, skipped };
}
