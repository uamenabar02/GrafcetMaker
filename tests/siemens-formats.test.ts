import { describe, it, expect } from 'vitest';
import { buildBrandXml, buildSiemensSdf, buildSiemensXml, parsePlcXml } from '../src/domain/siemens';
import { PLC_FORMATS } from '../src/domain/csvExport';
import { parsePlcCsv } from '../src/domain/csvImport';
import { buildSiemensXlsx, readZipEntries } from '../src/domain/xlsx';
import type { SymbolEntry } from '../src/domain/model';

const symbols: SymbolEntry[] = [
  { name: 'Start_Pushbutton', description: 'Start; pushbutton & go', address: '%I0.0', kind: 'input', dataType: 'Bool' },
  { name: 'Motor_Output', description: 'Motor <output>', address: '%Q0.1', kind: 'output' },
  { name: 'Counter_HZ', description: 'Hour counter', address: '%MW10', kind: 'variable', dataType: 'Int' },
];

describe('Siemens SDF export', () => {
  it('writes quoted semicolon rows with the TIA 10-column header', () => {
    const sdf = buildSiemensSdf(symbols);
    const [head, first] = sdf.split('\r\n');
    expect(head.startsWith('"Name";"Path";"Data Type";"Logical Address";"Comment"')).toBe(true);
    expect(first).toContain('"Start_Pushbutton";"Default tag table";"Bool";"%I0.0"');
    expect(first).toContain('"Start; pushbutton & go"');
  });
  it('round-trips through the CSV parser (SDF is semicolon-quoted text)', () => {
    const { entries } = parsePlcCsv(buildSiemensSdf(symbols));
    expect(entries.map((e) => e.name)).toEqual(symbols.map((s) => s.name));
    expect(entries.map((e) => e.kind)).toEqual(['input', 'output', 'variable']);
    expect(entries[0].description).toBe('Start; pushbutton & go');
  });
});

describe('Siemens Simatic-ML XML export/import', () => {
  it('writes SW.Tags.PlcTagTable with escaped values', () => {
    const xml = buildSiemensXml(symbols);
    expect(xml).toContain('<SW.Tags.PlcTagTable ID="0"');
    expect(xml).toContain('<SW.Tags.PlcTag ID="1"');
    expect(xml).toContain('<Datatype>Bool</Datatype>');
    expect(xml).toContain('<LogicalAddress>%I0.0</LogicalAddress>');
    expect(xml).toContain('Start; pushbutton &amp; go');
    expect(xml).toContain('Motor &lt;output&gt;');
  });
  it('round-trips through parsePlcXml', () => {
    const { entries } = parsePlcXml(buildSiemensXml(symbols));
    expect(entries.map((e) => e.name)).toEqual(symbols.map((s) => s.name));
    expect(entries.map((e) => e.kind)).toEqual(['input', 'output', 'variable']);
    expect(entries[0].description).toBe('Start; pushbutton & go');
    expect(entries[1].description).toBe('Motor <output>');
    expect(entries[2].dataType).toBe('Int');
  });
  it('tolerates DataType casing and Text-element comments', () => {
    const xml = `<Document><SW.Tags.PlcTagTable ID="0"><ObjectList>
      <SW.Tags.PlcTag ID="7"><AttributeList>
        <Name>Alt_Tag</Name><DataType>Int</DataType><LogicalAddress>%MW20</LogicalAddress>
        <Comment><CultureInfo><Text>Alt comment</Text></CultureInfo></Comment>
      </AttributeList></SW.Tags.PlcTag>
    </ObjectList></SW.Tags.PlcTagTable></Document>`;
    const { entries } = parsePlcXml(xml);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Alt_Tag', address: '%MW20', dataType: 'Int', description: 'Alt comment', kind: 'variable' });
  });
});

describe('Siemens XLSX writer alignment with TIA-generated files', () => {
  it('writes BOM, x:-prefixed parts, s="0" cells and Calibri styles', async () => {
    const bytes = buildSiemensXlsx(symbols);
    const entries = await readZipEntries(bytes);
    const wb = entries.get('xl/workbook.xml')!;
    expect([wb[0], wb[1], wb[2]]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM like TIA
    expect(new TextDecoder().decode(wb)).toContain('<x:sheet name="PLC Tags"');
    const sheet = new TextDecoder().decode(entries.get('xl/worksheets/sheet1.xml')!);
    expect(sheet).toContain('<x:c r="A1" s="0" t="s">');
    expect(sheet).toContain('<x:c r="I2" s="0" t="s">'); // even empty cells like TIA
    const styles = new TextDecoder().decode(entries.get('xl/styles.xml')!);
    expect(styles).toContain('Calibri');
    expect(entries.has('docProps/custom.xml')).toBe(true);
  });
});

describe('per-brand accepted format sets', () => {
  it('match each vendor IDE interchange formats', () => {
    expect(PLC_FORMATS.siemens).toEqual(['xlsx', 'sdf', 'xml']); // TIA Portal import dialog
    expect(PLC_FORMATS.beckhoff).toEqual(['csv', 'xml']); // TwinCAT 3 tag lists + PLCopen XML
    expect(PLC_FORMATS.omron).toEqual(['csv']); // Sysmac Studio variable tables (CSV)
    expect(PLC_FORMATS.schneider).toEqual(['csv', 'xml']); // Machine Expert variable exchange
  });
});

describe('generic brand XML (Beckhoff/Schneider)', () => {
  it('round-trips through parsePlcXml fallback', () => {
    const { entries } = parsePlcXml(buildBrandXml(symbols));
    expect(entries.map((e) => e.name)).toEqual(symbols.map((s) => s.name));
    expect(entries.map((e) => e.kind)).toEqual(['input', 'output', 'variable']);
    expect(entries[0].description).toBe('Start; pushbutton & go');
  });
  it('imports element-form variables', () => {
    const xml = `<Variables>
      <Variable><Name>Motor_X</Name><Type>BOOL</Type><Address>%IX0.0</Address><Comment>Motor</Comment></Variable>
      <variable name="Temp_1" type="INT" address="%MW3" comment="Temp" />
    </Variables>`;
    const { entries } = parsePlcXml(xml);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ name: 'Motor_X', address: '%IX0.0', dataType: 'BOOL', kind: 'input', description: 'Motor' });
    expect(entries[1]).toMatchObject({ name: 'Temp_1', address: '%MW3', kind: 'variable' });
  });
  it('imports PLCopen derived-type variables with location address', () => {
    const xml = `<variables><variable name="Counter_1"><type><derived name="INT" /></type><location address="%MW5" /></variable></variables>`;
    const { entries } = parsePlcXml(xml);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: 'Counter_1', address: '%MW5', dataType: 'INT', kind: 'variable' });
  });
});
