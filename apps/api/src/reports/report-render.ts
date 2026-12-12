import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { safeCell } from '../common/spreadsheet.js';
import {
  type CellValue,
  displayCell,
  type ReportColumn,
  type ReportTable,
} from './report-table.js';

/** Excel: judul, keterangan, tabel dengan header beku & baris total. */
export async function renderXlsx(table: ReportTable): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HRIS Absensi';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(table.title.slice(0, 31), {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  const headerRow = table.subtitle.length + 3;
  sheet.views = [{ state: 'frozen', ySplit: headerRow }];
  sheet.getCell(1, 1).value = table.title;
  sheet.getCell(1, 1).font = { bold: true, size: 14 };
  table.subtitle.forEach((line, i) => {
    sheet.getCell(i + 2, 1).value = line;
    sheet.getCell(i + 2, 1).font = { color: { argb: 'FF475569' } };
  });
  table.columns.forEach((column, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = Math.max(6, Math.round(column.width * 1.15));
    const cell = sheet.getCell(headerRow, i + 1);
    cell.value = column.kind === 'minutes' ? `${column.header} (menit)` : column.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.alignment = { vertical: 'middle', wrapText: true, horizontal: column.align ?? 'left' };
  });
  sheet.getRow(headerRow).height = 30;
  const write = (values: Record<string, CellValue>, bold = false) => {
    const row = sheet.addRow(table.columns.map((c) => safeCell(values[c.key] ?? null)));
    row.eachCell((cell, colNumber) => {
      const column = table.columns[colNumber - 1]!;
      cell.alignment = { horizontal: column.align ?? 'left' };
      if (column.kind === 'percent') cell.numFmt = '0.0"%"';
      if (bold) cell.font = { bold: true };
    });
  };
  for (const row of table.rows) write(row);
  if (table.totals) write(table.totals, true);
  if (table.notes?.length) {
    sheet.addRow([]);
    for (const note of table.notes)
      sheet.addRow([note]).font = { italic: true, color: { argb: 'FF64748B' } };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const MARGIN = 28;
const FONT_SIZE = 7.5;
const ROW_PAD = 3;

/** PDF A4 lanskap: header tabel diulang tiap halaman, baris belang, nomor halaman. */
export function renderPdf(table: ReportTable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: MARGIN,
      bufferPages: true,
      info: { Title: table.title, Author: 'HRIS Absensi' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const usable = doc.page.width - MARGIN * 2;
    const totalWidth = table.columns.reduce((sum, c) => sum + c.width, 0);
    const widths = table.columns.map((c) => (c.width / totalWidth) * usable);
    const bottom = doc.page.height - MARGIN - 16;

    doc.font('Helvetica-Bold').fontSize(14).text(table.title, MARGIN, MARGIN);
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569');
    for (const line of table.subtitle) doc.text(line);
    doc.fillColor('#000000').moveDown(0.6);

    const rowHeight = (cells: string[], font: string) => {
      doc.font(font).fontSize(FONT_SIZE);
      return (
        Math.max(
          ...cells.map((text, i) => doc.heightOfString(text, { width: widths[i]! - ROW_PAD * 2 })),
        ) +
        ROW_PAD * 2
      );
    };
    const drawRow = (
      cells: string[],
      y: number,
      options: { font: string; fill?: string; color?: string },
    ) => {
      const height = rowHeight(cells, options.font);
      if (options.fill) doc.rect(MARGIN, y, usable, height).fill(options.fill);
      doc
        .font(options.font)
        .fontSize(FONT_SIZE)
        .fillColor(options.color ?? '#000000');
      let x = MARGIN;
      cells.forEach((text, i) => {
        const column: ReportColumn = table.columns[i]!;
        doc.text(text, x + ROW_PAD, y + ROW_PAD, {
          width: widths[i]! - ROW_PAD * 2,
          align: column.align ?? 'left',
        });
        x += widths[i]!;
      });
      doc.fillColor('#000000');
      return height;
    };
    const headerCells = table.columns.map((c) => c.header);
    const drawHeader = (y: number) =>
      drawRow(headerCells, y, { font: 'Helvetica-Bold', fill: '#1d4ed8', color: '#ffffff' });

    let y = doc.y;
    y += drawHeader(y);
    const body = table.rows.map((row) =>
      table.columns.map((c) => displayCell(c, row[c.key] ?? null)),
    );
    if (!body.length) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(9)
        .text('Tidak ada data untuk filter ini.', MARGIN, y + 6);
      y = doc.y;
    }
    body.forEach((cells, index) => {
      const height = rowHeight(cells, 'Helvetica');
      if (y + height > bottom) {
        doc.addPage();
        y = MARGIN;
        y += drawHeader(y);
      }
      y += drawRow(cells, y, { font: 'Helvetica', fill: index % 2 ? '#f1f5f9' : undefined });
    });
    if (table.totals) {
      const cells = table.columns.map((c) =>
        table.totals![c.key] === undefined ? '' : displayCell(c, table.totals![c.key] ?? null),
      );
      if (y + rowHeight(cells, 'Helvetica-Bold') > bottom) {
        doc.addPage();
        y = MARGIN;
      }
      y += drawRow(cells, y, { font: 'Helvetica-Bold', fill: '#e2e8f0' });
    }
    if (table.notes?.length) {
      doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#64748b');
      let noteY = y + 8;
      for (const note of table.notes) {
        if (noteY > bottom) {
          doc.addPage();
          noteY = MARGIN;
        }
        doc.text(note, MARGIN, noteY, { width: usable });
        noteY = doc.y + 2;
      }
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor('#64748b')
        .text(
          `${table.title} · Halaman ${i + 1} dari ${range.count}`,
          MARGIN,
          doc.page.height - MARGIN - 8,
          {
            width: usable,
            align: 'right',
            lineBreak: false,
          },
        );
    }
    doc.end();
  });
}
