'use server';

import {
  createHolidaySchema,
  generateNationalHolidaysSchema,
  type HolidayImportResult,
  importHolidaysSchema,
  parseHolidayText,
  updateHolidaySchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';

export interface HolidayActionState {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

const uuid = z.string().uuid();

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

const summary = ({ created, updated, skipped }: HolidayImportResult) =>
  [
    `${created} ditambahkan`,
    updated ? `${updated} diperbarui` : null,
    skipped ? `${skipped} dilewati (sudah ada)` : null,
  ]
    .filter(Boolean)
    .join(', ');

export async function saveHolidayAction(
  _prev: HolidayActionState | null,
  formData: FormData,
): Promise<HolidayActionState> {
  const current = await session();
  const id = text(formData, 'id');
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const input = {
    date: text(formData, 'date'),
    name: text(formData, 'name'),
    type: text(formData, 'type') || undefined,
  };
  const parsed = id
    ? updateHolidaySchema.safeParse(input)
    : createHolidaySchema.safeParse({
        ...input,
        companyId: text(formData, 'companyId') || undefined,
      });
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const result = await apiFetch(
    id ? `/holidays/${id}` : '/holidays',
    { method: id ? 'PATCH' : 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) {
    return {
      error: result.error.message,
      fieldErrors:
        result.error.code === 'HOLIDAY_DATE_TAKEN' ? { date: [result.error.message] } : undefined,
    };
  }
  refresh();
  return { ok: true, message: id ? 'Hari libur diperbarui.' : 'Hari libur ditambahkan.' };
}

export async function deleteHolidayAction(id: string): Promise<HolidayActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const result = await apiFetch(`/holidays/${id}`, { method: 'DELETE' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Hari libur dihapus.' };
}

export async function generateNationalAction(
  year: number,
  companyId?: string,
): Promise<HolidayActionState> {
  const current = await session();
  const parsed = generateNationalHolidaysSchema.safeParse({ year, companyId });
  if (!parsed.success) return { error: 'Tahun tidak valid' };
  const result = await apiFetch<HolidayImportResult>(
    '/holidays/generate-national',
    { method: 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: `Libur nasional ${year}: ${summary(result.data)}.` };
}

/** Impor dari teks tempel (satu baris satu hari: YYYY-MM-DD;Nama[;jenis]). */
export async function importHolidaysAction(input: {
  text: string;
  overwrite: boolean;
  companyId?: string;
}): Promise<HolidayActionState> {
  const current = await session();
  const parsedText = parseHolidayText(input.text);
  if (parsedText.errors.length) {
    const first = parsedText.errors
      .slice(0, 3)
      .map((e) => `baris ${e.line}: ${e.message}`)
      .join('; ');
    return { error: `Ada ${parsedText.errors.length} baris tidak valid — ${first}` };
  }
  const parsed = importHolidaysSchema.safeParse({
    holidays: parsedText.holidays,
    overwrite: input.overwrite,
    companyId: input.companyId,
  });
  if (!parsed.success)
    return { error: z.flattenError(parsed.error).fieldErrors.holidays?.[0] ?? 'Data tidak valid' };
  const result = await apiFetch<HolidayImportResult>(
    '/holidays/import',
    { method: 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: `Impor selesai: ${summary(result.data)}.` };
}
