import { describe, expect, it } from 'vitest';
import { safeCell } from './spreadsheet.js';

describe('safeCell', () => {
  it('menetralkan teks yang bisa dieksekusi sebagai rumus', () => {
    expect(safeCell('=HYPERLINK("http://x","klik")')).toBe('\'=HYPERLINK("http://x","klik")');
    expect(safeCell('+62 812')).toBe("'+62 812");
    expect(safeCell('-1+1')).toBe("'-1+1");
    expect(safeCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(safeCell('\t=1')).toBe("'\t=1");
  });

  it('tidak mengubah teks biasa & angka', () => {
    expect(safeCell('Budi Santoso')).toBe('Budi Santoso');
    expect(safeCell(-5)).toBe(-5);
    expect(safeCell(null)).toBeNull();
  });
});
