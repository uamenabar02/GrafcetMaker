import { SymbolEntry } from './model';

// Export the per-diagram I/O symbol table back to PLC vendor tag-table CSVs
// (the reverse of csvImport.parsePlcCsv; round-trips through it).
export type PlcVendor = 'siemens' | 'beckhoff' | 'omron' | 'schneider';
export type PlcFormat = 'xlsx' | 'sdf' | 'xml' | 'csv';

/** Accepted interchange formats per PLC brand.
 *  Siemens TIA: XLSX/SDF/XML (per TIA import dialog).
 *  Beckhoff TwinCAT 3: CSV tag lists + XML (PLCopen/project export).
 *  Omron Sysmac Studio: CSV variable tables.
 *  Schneider Machine Expert: CSV + XML variable exchange. */
export const PLC_FORMATS: Record<PlcVendor, PlcFormat[]> = {
  siemens: ['xlsx', 'sdf', 'xml'],
  beckhoff: ['csv', 'xml'],
  omron: ['csv'],
  schneider: ['csv', 'xml'],
};

export function acceptForFormat(fmt: PlcFormat): string {
  switch (fmt) {
    case 'xlsx':
      return '.xlsx,.xlsm';
    case 'sdf':
      return '.sdf';
    case 'xml':
      return '.xml';
    default:
      return '.csv,.txt,text/csv';
  }
}

function quote(field: string, delim: string): string {
  const f = String(field ?? '');
  return f.includes(delim) || f.includes('"') || f.includes('\n') || f.includes('\r')
    ? `"${f.replace(/"/g, '""')}"`
    : f;
}

function quoteAll(field: string): string {
  return `"${String(field ?? '').replace(/"/g, '""')}"`;
}

const dataTypeOf = (s: SymbolEntry) => (s.dataType || 'BOOL').trim() || 'BOOL';

export function symbolsToPlcCsv(symbols: SymbolEntry[], vendor: PlcVendor = 'siemens'): string {
  const rows = symbols.filter((s) => s.name.trim());
  const lines: string[] = [];
  if (vendor === 'siemens') {
    lines.push('Name;Path;Data type;Logical address;Comment');
    for (const s of rows)
      lines.push([quote(s.name, ';'), '', quote(dataTypeOf(s), ';'), quote(s.address, ';'), quote(s.description, ';')].join(';'));
  } else if (vendor === 'beckhoff') {
    lines.push('Name,Type,Address,Comment');
    for (const s of rows)
      lines.push([quote(s.name, ','), quote(dataTypeOf(s), ','), quote(s.address, ','), quote(s.description, ',')].join(','));
  } else if (vendor === 'omron') {
    lines.push('"Name","Data Type","Location","Comment"');
    for (const s of rows)
      lines.push([quoteAll(s.name), quoteAll(dataTypeOf(s)), quoteAll(s.address), quoteAll(s.description)].join(','));
  } else {
    lines.push('Variable;Type;Address;Comment');
    for (const s of rows)
      lines.push([quote(s.name, ';'), quote(dataTypeOf(s), ';'), quote(s.address, ';'), quote(s.description, ';')].join(';'));
  }
  return lines.join('\r\n') + '\r\n';
}
