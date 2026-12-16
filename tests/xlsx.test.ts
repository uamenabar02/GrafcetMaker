import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSiemensXlsx, parsePlcXlsx, readZipEntries } from '../src/domain/xlsx';
import type { SymbolEntry } from '../src/domain/model';

describe('Siemens xlsx export → import round-trip', () => {
  const symbols: SymbolEntry[] = [
    { name: 'Start_Pushbutton', description: 'Start; pushbutton & go', address: '%I0.0', kind: 'input', dataType: 'Bool' },
    { name: 'Motor_Output', description: 'Motor output', address: '%Q0.1', kind: 'output' },
    { name: 'Counter_HZ', description: 'Hour counter', address: '%MW10', kind: 'variable', dataType: 'Int' },
  ];

  it('produces a real ZIP workbook with PLC Tags + TagTable Properties sheets', async () => {
    const bytes = buildSiemensXlsx(symbols);
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    const entries = await readZipEntries(bytes);
    expect([...entries.keys()]).toEqual(expect.arrayContaining([
      '[Content_Types].xml',
      'xl/workbook.xml',
      'xl/sharedStrings.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]));
    const wb = new TextDecoder().decode(entries.get('xl/workbook.xml'));
    expect(wb).toContain('PLC Tags');
    expect(wb).toContain('TagTable Properties');
  });

  it('round-trips names, addresses, kinds, datatypes and comments', async () => {
    const { entries } = await parsePlcXlsx(buildSiemensXlsx(symbols));
    expect(entries.map((e) => e.name)).toEqual(symbols.map((s) => s.name));
    expect(entries.map((e) => e.address)).toEqual(symbols.map((s) => s.address));
    expect(entries.map((e) => e.kind)).toEqual(['input', 'output', 'variable']);
    expect(entries[0].description).toBe('Start; pushbutton & go');
    expect(entries[0].dataType).toBe('Bool');
    expect(entries[2].dataType).toBe('Int');
  });
});

describe('Siemens TIA-shaped fixture import (deflated, x:-prefixed XML)', () => {
  it('parses tests/fixtures/plctags-sample.xlsx', async () => {
    const data = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'plctags-sample.xlsx'));
    const { entries, skipped } = await parsePlcXlsx(data);
    expect(skipped).toBe(0);
    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatchObject({ name: 'Clock_Byte', address: '%MB0', dataType: 'Byte', kind: 'variable' });
    expect(entries[1]).toMatchObject({ name: 'Start_Pushbutton', address: '%I0.0', dataType: 'Bool', kind: 'input', description: 'Start; pushbutton' });
    // sparse row: missing Path cell must not shift columns
    expect(entries[2]).toMatchObject({ name: 'Motor_Output', address: '%Q0.1', kind: 'output' });
    expect(entries[3]).toMatchObject({ name: 'Counter_HZ', address: '%MW10', dataType: 'Int', kind: 'variable' });
    // inlineStr cells
    expect(entries[4]).toMatchObject({ name: 'Indexer_Start', address: '%M20.0', kind: 'variable', description: 'Indexer start' });
  });
});
