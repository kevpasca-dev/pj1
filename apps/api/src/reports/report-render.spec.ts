import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { emptyRecap } from './report-core.js';
import { renderPdf, renderXlsx } from './report-render.js';
import { displayCell, monthlyTable } from './report-table.js';

const recap = {
  ...emptyRecap(),
  workingDays: 20,
  present: 18,
  late: 2,
  lateMinutes: 75,
  attendanceRate: 94.7,
};
const table = monthlyTable({
  company: 'PT Uji',
  timeZone: 'Asia/Jakarta',
  from: '2025-12-01',
  to: '2025-12-31',
  generatedAt: new Date('2026-01-01T02:00:00Z'),
  rows: Array.from({ length: 120 }, (_, i) => ({
    employee: { employeeNo: `E${i}`, fullName: `Karyawan ${i}`, department: 'Operasional' },
    recap,
  })),
  totals: recap,
});

describe('render laporan', () => {
  it('Excel berisi judul, header, baris data & total', async () => {
    const buffer = await renderXlsx(table);
    expect(buffer.subarray(0, 2).toString()).toBe('PK');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0]!;
    expect(sheet.getCell(1, 1).value).toBe('Rekap kehadiran');
    expect(sheet.getCell(2, 1).value).toBe('PT Uji');
    const headerRow = sheet.getRow(6);
    expect(headerRow.getCell(3).value).toBe('Nama');
    expect(sheet.getRow(7).getCell(3).value).toBe('Karyawan 0');
    expect(sheet.getRow(7 + 120).getCell(3).value).toBe('Total');
  });

  it('PDF beberapa halaman', async () => {
    const buffer = await renderPdf(table);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    const pages = buffer.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(1);
  });

  it('format sel', () => {
    expect(displayCell({ key: 'x', header: '', width: 1, kind: 'minutes' }, 75)).toBe('1j 15m');
    expect(displayCell({ key: 'x', header: '', width: 1, kind: 'percent' }, 94.7)).toBe('94,7%');
    expect(displayCell({ key: 'x', header: '', width: 1 }, null)).toBe('—');
  });
});
