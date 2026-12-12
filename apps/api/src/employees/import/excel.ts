import ExcelJS from 'exceljs';
import { safeCell } from '../../common/spreadsheet.js';
import {
  EMPLOYEE_IMPORT_COLUMNS,
  EMPLOYEE_IMPORT_ALIASES_NOTE,
  type ImportRowError,
  IMPORT_MAX_ROWS,
} from '@hris/shared';

export type ImportColumnKey = (typeof EMPLOYEE_IMPORT_COLUMNS)[number]['key'];
export type RawImportRow = { row: number } & Partial<Record<ImportColumnKey, string>>;

/** Nilai sel apa pun (teks, angka, tanggal, hyperlink, rich text, rumus) → string rapi. */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value)
      return value.richText
        .map((part) => part.text)
        .join('')
        .trim();
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('error' in value) return '';
  }
  return String(value).trim();
}

/** Template impor: lembar data (judul kolom + contoh) dan lembar petunjuk. */
export async function buildImportTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HRIS';
  const sheet = workbook.addWorksheet('Karyawan', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = EMPLOYEE_IMPORT_COLUMNS.map((column) => ({
    header: column.header,
    key: column.key,
    width: Math.max(16, column.header.length + 2),
    // Semua kolom teks agar NIK "0012" & tanggal tidak diubah Excel.
    style: { numFmt: '@' },
  }));
  sheet.getRow(1).eachCell((cell, index) => {
    const column = EMPLOYEE_IMPORT_COLUMNS[index - 1]!;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: column.required ? 'FF1D4ED8' : 'FF64748B' },
    };
  });
  sheet.addRow(Object.fromEntries(EMPLOYEE_IMPORT_COLUMNS.map((c) => [c.key, c.example])));
  sheet.getRow(2).font = { italic: true, color: { argb: 'FF94A3B8' } };

  const help = workbook.addWorksheet('Petunjuk');
  help.columns = [{ width: 32 }, { width: 12 }, { width: 70 }];
  help.addRow(['Kolom', 'Wajib', 'Keterangan']).font = { bold: true };
  for (const column of EMPLOYEE_IMPORT_COLUMNS) {
    help.addRow([column.header, column.required ? 'Ya' : 'Tidak', column.description]);
  }
  help.addRow([]);
  help.addRow(['Catatan']).font = { bold: true };
  for (const note of [
    'Hapus baris contoh (baris 2, huruf miring) sebelum mengunggah.',
    `Maksimal ${IMPORT_MAX_ROWS} baris per file, ukuran file maksimal 2 MB.`,
    EMPLOYEE_IMPORT_ALIASES_NOTE,
    'Baris yang tidak valid dilewati dan dicantumkan di laporan error; baris valid tetap disimpan.',
  ]) {
    help.addRow([note]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export class ImportFileError extends Error {}

/** Baca lembar pertama; kolom dicocokkan berdasarkan judul (urutan bebas). */
export async function readImportRows(file: Buffer): Promise<RawImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(file as unknown as ExcelJS.Buffer);
  } catch {
    throw new ImportFileError('File bukan Excel (.xlsx) yang valid');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new ImportFileError('File tidak memiliki lembar kerja');

  const headerToKey = new Map(
    EMPLOYEE_IMPORT_COLUMNS.map((c) => [normalizeHeader(c.header), c.key] as const),
  );
  const columnKeys = new Map<number, ImportColumnKey>();
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const key = headerToKey.get(normalizeHeader(cellText(cell.value)));
    if (key) columnKeys.set(colNumber, key);
  });
  const missing = EMPLOYEE_IMPORT_COLUMNS.filter(
    (c) => c.required && ![...columnKeys.values()].includes(c.key),
  );
  if (missing.length) {
    throw new ImportFileError(
      `Kolom wajib tidak ditemukan: ${missing.map((c) => c.header).join(', ')}. Gunakan template terbaru.`,
    );
  }

  const rows: RawImportRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const record: RawImportRow = { row: rowNumber };
    let filled = false;
    for (const [colNumber, key] of columnKeys) {
      const text = cellText(row.getCell(colNumber).value);
      if (text) {
        record[key] = text;
        filled = true;
      }
    }
    if (filled) rows.push(record);
  });
  if (rows.length === 0) throw new ImportFileError('Tidak ada data karyawan di file');
  if (rows.length > IMPORT_MAX_ROWS) {
    throw new ImportFileError(`Jumlah baris melebihi batas ${IMPORT_MAX_ROWS}`);
  }
  return rows;
}

/** Laporan error: satu baris per kesalahan. */
export async function buildErrorReport(errors: ImportRowError[]): Promise<Buffer> {
  const headers = new Map<string, string>(EMPLOYEE_IMPORT_COLUMNS.map((c) => [c.key, c.header]));
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Error');
  sheet.columns = [
    { header: 'Baris', key: 'row', width: 8 },
    { header: 'Kolom', key: 'field', width: 32 },
    { header: 'Kesalahan', key: 'message', width: 80 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const error of errors) {
    sheet.addRow({
      row: error.row,
      field: safeCell(headers.get(error.field) ?? error.field),
      message: safeCell(error.message),
    });
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function normalizeHeader(header: string) {
  return header.toLowerCase().replace(/\s+/g, ' ').trim();
}
