import { randomBytes } from 'node:crypto';

/**
 * UUID versi 7 (RFC 9562): 48 bit timestamp milidetik + data acak.
 * Dipakai untuk INSERT lewat SQL mentah, karena `@default(uuid(7))` di schema.prisma
 * dibuat oleh Prisma Client, bukan oleh database.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  const timestamp = BigInt(now);
  for (let i = 0; i < 6; i++) {
    bytes[i] = Number((timestamp >> BigInt(8 * (5 - i))) & 0xffn);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // versi 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // varian RFC 9562
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
