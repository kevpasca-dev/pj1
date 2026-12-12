/**
 * Cegah formula/CSV injection (T-10.03): teks dari pengguna yang diawali `= + - @` atau
 * tab/CR akan dieksekusi sebagai rumus oleh Excel/LibreOffice. Awali dengan tanda kutip
 * tunggal agar tampil sebagai teks. Angka & nilai lain tidak diubah.
 */
export function safeCell<T>(value: T): T | string {
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
