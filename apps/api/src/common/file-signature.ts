export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

const startsWith = (buf: Uint8Array, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

/**
 * Tipe gambar sebenarnya dari tanda tangan file (magic bytes), bukan dari Content-Type
 * kiriman klien (T-10.03). Null bila bukan JPEG/PNG/WebP.
 */
export function detectImageType(buf: Uint8Array): ImageMime | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  // RIFF....WEBP
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  return null;
}

/** File gambar valid: tipe sebenarnya termasuk daftar yang diizinkan. */
export function isAllowedImage(buf: Uint8Array, allowed: readonly string[]): boolean {
  const type = detectImageType(buf);
  return type !== null && allowed.includes(type);
}
