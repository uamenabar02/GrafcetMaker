import { describe, it, expect } from 'vitest';
import { crc32, storeZip } from '../src/domain/zip';

const enc = new TextEncoder();

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
  });
  it('is 0 for empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('storeZip', () => {
  it('writes local header, central directory and EOCD with correct counts', () => {
    const zip = storeZip(
      [
        { name: 'a.grafcetio', data: enc.encode('{"x":1}') },
        { name: 'sub/b.grafcetio', data: enc.encode('hello') },
      ],
      new Date(2026, 0, 15, 12, 0, 0),
    );
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04
    const text = new TextDecoder().decode(zip);
    expect(text).toContain('a.grafcetio');
    expect(text).toContain('sub/b.grafcetio');
    expect(text).toContain('{"x":1}');
    expect(text).toContain('hello');
    // central directory signature present
    expect([...zip].some((_, i) => zip[i] === 0x50 && zip[i + 1] === 0x4b && zip[i + 2] === 0x01 && zip[i + 3] === 0x02)).toBe(true);
    // EOCD at the very end: PK\x05\x06, entry counts = 2
    const eocd = zip.slice(zip.length - 22);
    expect([...eocd.slice(0, 4)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
    expect(eocd[8] | (eocd[9] << 8)).toBe(2);
    expect(eocd[10] | (eocd[11] << 8)).toBe(2);
  });
  it('empty archive is just the 22-byte EOCD', () => {
    const zip = storeZip([]);
    expect(zip.length).toBe(22);
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });
});
