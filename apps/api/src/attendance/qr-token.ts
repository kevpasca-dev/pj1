import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * QR dinamis di layar kiosk (T-06.10): token = `lokasi.jendela.tanda`, berganti tiap
 * `rotateSec` detik. Tanda = HMAC-SHA256(rahasia server) sehingga tidak bisa dibuat klien.
 * Token jendela sebelumnya masih diterima (toleransi waktu pindai & unggah).
 */
export const QR_PREFIX = 'HRISQR1';

function sign(secret: string, locationId: string, window: number): string {
  return createHmac('sha256', secret)
    .update(`attendance-qr:${locationId}:${window}`)
    .digest('base64url')
    .slice(0, 22);
}

export function windowAt(now: number, rotateSec: number): number {
  return Math.floor(now / 1000 / rotateSec);
}

export function issueQrToken(
  secret: string,
  locationId: string,
  rotateSec: number,
  now = Date.now(),
) {
  const window = windowAt(now, rotateSec);
  return {
    token: `${QR_PREFIX}.${locationId}.${window}.${sign(secret, locationId, window)}`,
    expiresAt: new Date((window + 1) * rotateSec * 1000).toISOString(),
    rotateSec,
  };
}

/** Lokasi dari token valid; null bila palsu/kedaluwarsa. */
export function verifyQrToken(
  secret: string,
  token: string,
  rotateSec: number,
  now = Date.now(),
): string | null {
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== QR_PREFIX) return null;
  const [, locationId, windowText, signature] = parts as [string, string, string, string];
  const window = Number(windowText);
  if (!/^[0-9a-f-]{36}$/i.test(locationId) || !Number.isInteger(window)) return null;
  const current = windowAt(now, rotateSec);
  if (window !== current && window !== current - 1) return null;
  const expected = Buffer.from(sign(secret, locationId, window));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? locationId : null;
}
