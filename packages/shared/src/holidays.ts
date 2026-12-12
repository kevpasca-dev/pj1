import { addDays } from './time';

/** Tanggal Paskah (kalender Gregorian, algoritme Meeus/Jones/Butcher) sebagai YYYY-MM-DD. */
export function easterSundayDate(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Hari libur nasional Indonesia yang tanggalnya bisa dihitung pasti (tanggal tetap & berbasis Paskah).
 *
 * Libur berbasis kalender Hijriah, Saka, Imlek, dan Waisak serta cuti bersama ditetapkan
 * setiap tahun lewat SKB 3 Menteri, sehingga TIDAK dihitung di sini — HR mengimpornya
 * dari daftar resmi (fitur impor hari libur).
 */
export function fixedNationalHolidayDates(year: number): { date: string; name: string }[] {
  const pad = (n: number) => String(n).padStart(2, '0');
  const fixed = (month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
  const easter = easterSundayDate(year);
  return [
    { date: fixed(1, 1), name: 'Tahun Baru Masehi' },
    { date: addDays(easter, -2), name: 'Wafat Yesus Kristus' },
    { date: easter, name: 'Hari Paskah' },
    { date: fixed(5, 1), name: 'Hari Buruh Internasional' },
    { date: addDays(easter, 39), name: 'Kenaikan Yesus Kristus' },
    { date: fixed(6, 1), name: 'Hari Lahir Pancasila' },
    { date: fixed(8, 17), name: 'Hari Kemerdekaan Republik Indonesia' },
    { date: fixed(12, 25), name: 'Hari Raya Natal' },
  ].sort((x, y) => x.date.localeCompare(y.date));
}
