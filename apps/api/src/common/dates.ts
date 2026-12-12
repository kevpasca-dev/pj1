/** Tanggal (kolom DATE) → "YYYY-MM-DD". */
export const toDateString = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

/** "YYYY-MM-DD" → Date UTC tengah malam untuk kolom DATE (null/undefined diteruskan). */
export const fromDateString = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : new Date(`${value}T00:00:00Z`);

/** Versi wajib-isi dari `toDateString` / `fromDateString`. */
export const dateKey = (date: Date): string => date.toISOString().slice(0, 10);
export const dateValue = (value: string): Date => new Date(`${value}T00:00:00Z`);
