import { SymbolEntry, SymbolKind } from './model';

// Tolerant PLC tag-table CSV importer for the major vendor export formats:
//   Siemens TIA Portal   : semicolon, "Name;Path;Data type;Logical address;Comment"
//   Beckhoff TwinCAT     : comma/tab, "Name,Type,Address[,Comment]"
//   Omron Sysmac Studio  : comma quoted, "Name,Data Type,Location,Comment"
//   Schneider MachineExp.: semicolon, "Variable;Type;Address;Comment"
// Addresses like %I0.0 / %IX0.0 / %E0.0 -> input, %Q/%QX/%A -> output,
// %M/%MW/%DB and numeric offsets -> variable.

function sniffDelimiter(headerLine: string): string {
  let best = ',';
  let bestCount = -1;
  for (const d of [';', ',', '\t']) {
    const parts = splitCsvLine(headerLine, d);
    if (parts.length > bestCount) {
      bestCount = parts.length;
      best = d;
    }
  }
  return best;
}

export function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

const HEADER_ALIASES: Record<string, 'name' | 'address' | 'comment' | 'dataType'> = {
  name: 'name',
  tag: 'name',
  tagname: 'name',
  variable: 'name',
  variablename: 'name',
  symbol: 'name',
  symbolname: 'name',
  identifier: 'name',
  nombre: 'name',
  address: 'address',
  logicaladdress: 'address',
  logischeadresse: 'address',
  ioaddress: 'address',
  plcaddress: 'address',
  location: 'address',
  direccion: 'address',
  adresse: 'address',
  relativeaddress: 'address',
  offsetaddress: 'address',
  offset: 'address',
  comment: 'comment',
  kommentar: 'comment',
  bemerkung: 'comment',
  description: 'comment',
  descripcion: 'comment',
  descriptioncomment: 'comment',
  comments: 'comment',
  beschreibung: 'comment',
  datatype: 'dataType',
  type: 'dataType',
  datentyp: 'dataType',
  tipo: 'dataType',
};

export function inferKind(address: string, dataType: string): SymbolKind {
  const a = address.trim().toUpperCase().replace(/\s+/g, '');
  if (/^%(E|I|IX|IB|IW|ID|IN|X|EX)/.test(a) || /^I(\.|X|B|W|D|$)/.test(a)) return 'input';
  if (/^E\d/.test(a)) return 'input'; // Omron-style E0.00 / E0_00 input area
  if (/^%(A|Q|QX|QB|QW|QD|QN)/.test(a) || /^Q(\.|X|B|W|D|$)/.test(a)) return 'output';
  const dt = dataType.toLowerCase();
  if (/\binput\b/.test(dt)) return 'input';
  if (/\boutput\b/.test(dt)) return 'output';
  return 'variable';
}

export interface CsvImportResult {
  entries: SymbolEntry[];
  skipped: number;
}

export function parsePlcCsv(text: string): CsvImportResult {
  const clean = text.replace(/^\uFEFF/, '');
  const rawLines = clean.split(/\r\n|\r|\n/).filter((l) => l.trim().length > 0);
  if (!rawLines.length) return { entries: [], skipped: 0 };

  // Some vendor exports prepend title/preamble lines before the header row,
  // so scan the first few lines for a recognisable header.
  let delimiter = sniffDelimiter(rawLines[0]);
  let header = splitCsvLine(rawLines[0], delimiter).map(norm);
  let headerIdx = -1;
  for (let i = 0; i < Math.min(6, rawLines.length); i++) {
    const d = sniffDelimiter(rawLines[i]);
    const h = splitCsvLine(rawLines[i], d).map(norm);
    const mappedCount = h.filter((x) => HEADER_ALIASES[x]).length;
    const hasName = h.some((x) => HEADER_ALIASES[x] === 'name');
    if (mappedCount >= 2 || hasName) {
      delimiter = d;
      header = h;
      headerIdx = i;
      break;
    }
  }
  const rows = rawLines.map((l) => splitCsvLine(l, delimiter));
  return entriesFromGrid(header, rows, headerIdx + 1);
}

/**
 * Shared grid → symbol-entries mapping (CSV text and XLSX sheets).
 * `header` are the header-row cells (raw); `rows` includes the header row
 * when `skipRows` > 0. Positional fallbacks apply when no header is recognised.
 */
export function entriesFromGrid(headerRaw: string[], rows: string[][], skipRows: number): CsvImportResult {
  const header = headerRaw.map(norm);
  const colMap: Record<'name' | 'address' | 'comment' | 'dataType', number> = {
    name: -1,
    address: -1,
    comment: -1,
    dataType: -1,
  };
  header.forEach((h, i) => {
    const field = HEADER_ALIASES[h];
    if (field && colMap[field] === -1) colMap[field] = i;
  });
  const hasHeader = skipRows > 0 && (colMap.name !== -1 || colMap.address !== -1);
  const dataRows = hasHeader ? rows.slice(skipRows) : rows;
  if (!dataRows.length) return { entries: [], skipped: 0 };

  // Positional fallbacks when headers are missing/unrecognised.
  if (colMap.name === -1) colMap.name = 0;
  if (colMap.address === -1) {
    outer: for (let c = 0; c < dataRows[0].length; c++) {
      for (const r of dataRows) {
        if (r[c] && r[c].includes('%')) {
          colMap.address = c;
          break outer;
        }
      }
    }
  }
  if (colMap.comment === -1) {
    const last = dataRows[0].length - 1;
    if (last !== colMap.name && last !== colMap.address) colMap.comment = last;
  }

  const entries: SymbolEntry[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const row of dataRows) {
    const name = (colMap.name >= 0 ? row[colMap.name] : '')?.trim() || '';
    if (!name || (header.includes(norm(name)) && hasHeader)) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    const address = colMap.address >= 0 ? (row[colMap.address] || '').trim() : '';
    const dataType = colMap.dataType >= 0 ? (row[colMap.dataType] || '').trim() : '';
    const description = colMap.comment >= 0 ? (row[colMap.comment] || '').trim() : '';
    entries.push({
      name,
      description,
      address,
      kind: inferKind(address, dataType),
      ...(dataType ? { dataType } : {}),
    });
  }
  return { entries, skipped };
}
