import { describe, it, expect } from 'vitest';
import { parsePlcCsv, inferKind } from '../src/domain/csvImport';
import { symbolsToPlcCsv, type PlcVendor } from '../src/domain/csvExport';
import type { SymbolEntry } from '../src/domain/model';

describe('parsePlcCsv — Siemens TIA Portal (semicolon)', () => {
  const csv = [
    'Name;Path;Data type;Logical address;Comment',
    'Start_Pushbutton;;Bool;%I0.0;Start pushbutton',
    'Motor_Output;;Bool;%Q0.1;Motor output',
    'Counter_HZ;;Int;%MW10;Hour counter',
    'Tank_DB;;UDInt;%DB1.DBW4;Tank level raw',
  ].join('\n');
  const { entries } = parsePlcCsv(csv);
  it('imports all rows with kinds inferred from addresses', () => {
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({ name: 'Start_Pushbutton', kind: 'input', dataType: 'Bool', address: '%I0.0' });
    expect(entries[1].kind).toBe('output');
    expect(entries[2].kind).toBe('variable');
    expect(entries[3]).toMatchObject({ name: 'Tank_DB', description: 'Tank level raw' });
  });
});

describe('parsePlcCsv — Omron Sysmac (quoted comma)', () => {
  const csv = [
    '"Name","Data Type","Location","Comment"',
    '"Start_SW","BOOL","%IX0.00","Start switch, green"',
    '"Motor","BOOL","%QX0.01","Motor"',
  ].join('\n');
  const { entries } = parsePlcCsv(csv);
  it('handles quoted fields with embedded commas', () => {
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ name: 'Start_SW', kind: 'input', description: 'Start switch, green' });
    expect(entries[1].kind).toBe('output');
  });
});

describe('parsePlcCsv — Beckhoff / Schneider variants', () => {
  it('Beckhoff comma with numeric addresses -> variable kind, datatype kept', () => {
    const { entries } = parsePlcCsv('Name,Type,Address,Comment\nEL1008_CH1,BOOL,8.0,Digital input\n');
    expect(entries[0]).toMatchObject({ name: 'EL1008_CH1', dataType: 'BOOL', address: '8.0', kind: 'variable' });
  });
  it('Schneider semicolon with %IX/%QX', () => {
    const { entries } = parsePlcCsv('Variable;Type;Address;Comment\nStart_PB;BOOL;%IX0.0;Start\nMotor;BOOL;%QX0.0;Motor\n');
    expect(entries.map((e) => e.kind)).toEqual(['input', 'output']);
  });
  it('skips duplicates and empty names', () => {
    const { entries, skipped } = parsePlcCsv('Name,Address\nA,%I0.0\nA,%I0.1\n,%I0.2\n');
    expect(entries).toHaveLength(1);
    expect(skipped).toBeGreaterThanOrEqual(2);
  });
});

describe('symbolsToPlcCsv — export round-trips through parsePlcCsv', () => {
  const symbols: SymbolEntry[] = [
    { name: 'Start_Pushbutton', description: 'Start; pushbutton', address: '%I0.0', kind: 'input', dataType: 'Bool' },
    { name: 'Motor_Output', description: 'Motor output', address: '%Q0.1', kind: 'output' },
    { name: 'Counter_HZ', description: 'Hour counter', address: '%MW10', kind: 'variable', dataType: 'Int' },
  ];
  const vendors: PlcVendor[] = ['siemens', 'beckhoff', 'omron', 'schneider'];
  for (const vendor of vendors) {
    it(`${vendor}: names, addresses, kinds and descriptions survive`, () => {
      const csv = symbolsToPlcCsv(symbols, vendor);
      const { entries } = parsePlcCsv(csv);
      expect(entries.map((e) => e.name)).toEqual(symbols.map((s) => s.name));
      expect(entries.map((e) => e.address)).toEqual(symbols.map((s) => s.address));
      expect(entries.map((e) => e.kind)).toEqual(['input', 'output', 'variable']);
      expect(entries[0].description).toBe('Start; pushbutton');
    });
  }
  it('headers match each vendor layout', () => {
    expect(symbolsToPlcCsv(symbols, 'siemens').split('\r\n')[0]).toBe('Name;Path;Data type;Logical address;Comment');
    expect(symbolsToPlcCsv(symbols, 'beckhoff').split('\r\n')[0]).toBe('Name,Type,Address,Comment');
    expect(symbolsToPlcCsv(symbols, 'omron').split('\r\n')[0]).toBe('"Name","Data Type","Location","Comment"');
    expect(symbolsToPlcCsv(symbols, 'schneider').split('\r\n')[0]).toBe('Variable;Type;Address;Comment');
  });
});

describe('inferKind', () => {
  it('maps Siemens legacy %E/%A and %M', () => {
    expect(inferKind('%E0.0', '')).toBe('input');
    expect(inferKind('%A0.0', '')).toBe('output');
    expect(inferKind('%M0.0', '')).toBe('variable');
    expect(inferKind('', 'Bool')).toBe('variable');
  });
});
