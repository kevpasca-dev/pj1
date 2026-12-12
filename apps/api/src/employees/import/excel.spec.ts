import { EMPLOYEE_IMPORT_COLUMNS } from '@hris/shared';
import ExcelJS from 'exceljs';
import { ImportFileError, buildImportTemplate, cellText, readImportRows } from './excel.js';

async function workbookBuffer(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Data');
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('excel impor', () => {
  it('cellText menangani tanggal, hyperlink, rich text & rumus', () => {
    expect(cellText(new Date(Date.UTC(2025, 0, 2)))).toBe('2025-01-02');
    expect(cellText({ text: ' a@b.c ', hyperlink: 'mailto:a@b.c' })).toBe('a@b.c');
    expect(cellText({ richText: [{ text: 'Siti ' }, { text: 'Rahma' }] })).toBe('Siti Rahma');
    expect(cellText({ formula: 'A1', result: 42 } as ExcelJS.CellValue)).toBe('42');
    expect(cellText(null)).toBe('');
  });

  it('template bisa dibaca ulang & berisi baris contoh', async () => {
    const rows = await readImportRows(await buildImportTemplate());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ row: 2, employeeNo: 'EMP0101', employmentStatus: 'TETAP' });
  });

  it('kolom dicocokkan dari judul (urutan bebas), baris kosong dilewati', async () => {
    const buffer = await workbookBuffer([
      [
        'Nama Lengkap',
        'nik',
        'Status (TETAP/KONTRAK/PERCOBAAN/MAGANG)',
        'Tanggal Masuk (YYYY-MM-DD)',
      ],
      ['Budi', 'E1', 'TETAP', '2025-01-01'],
      [],
      ['Ani', 'E2', 'KONTRAK', '2025-01-01'],
    ]);
    const rows = await readImportRows(buffer);
    expect(rows.map((r) => [r.row, r.employeeNo, r.fullName])).toEqual([
      [2, 'E1', 'Budi'],
      [4, 'E2', 'Ani'],
    ]);
  });

  it('menolak file rusak, kolom wajib hilang, atau tanpa data', async () => {
    await expect(readImportRows(Buffer.from('bukan excel'))).rejects.toBeInstanceOf(
      ImportFileError,
    );
    await expect(readImportRows(await workbookBuffer([['NIK']]))).rejects.toThrow(/Kolom wajib/);
    const headersOnly = await workbookBuffer([EMPLOYEE_IMPORT_COLUMNS.map((c) => c.header)]);
    await expect(readImportRows(headersOnly)).rejects.toThrow(/Tidak ada data/);
  });
});
