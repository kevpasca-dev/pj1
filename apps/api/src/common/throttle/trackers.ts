import { createHash } from 'node:crypto';

/** Nama throttler: `default` per pengguna/kredensial, `ip` plafon kasar per alamat IP. */
export const THROTTLER = { default: 'default', ip: 'ip' } as const;

type Req = {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

/** Verifikasi access token (tanda tangan & kedaluwarsa); `sub` bila sah. */
export type AccessTokenVerifier = (token: string) => Promise<{ sub: string }>;

/** IP klien (sudah memperhitungkan `trust proxy` Express). */
export const clientIp = (req: Req) => req.ip ?? 'unknown';

const digest = (value: string) =>
  createHash('sha256').update(value).digest('base64url').slice(0, 22);

/**
 * Kredensial di body endpoint publik auth: identitas login, email lupa password, refresh token,
 * atau token reset. Dipakai agar batas ketat auth berlaku per akun/token, bukan per IP saja.
 */
function credentialOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  for (const key of ['identifier', 'email'] as const) {
    if (typeof b[key] === 'string' && b[key])
      return `${key}:${b[key].trim().toLowerCase().slice(0, 200)}`;
  }
  for (const key of ['refreshToken', 'token'] as const) {
    if (typeof b[key] === 'string' && b[key]) return `${key}:${b[key].slice(0, 300)}`;
  }
  return null;
}

/**
 * Pelacak throttler `default`:
 * - access token sah → per pengguna (`u:<id>`): karyawan di balik satu IP NAT kantor tidak saling
 *   menghabiskan kuota saat absen bersamaan di jam masuk;
 * - endpoint auth publik → per IP + akun/token (hash), sehingga satu akun yang ditebak password-nya
 *   tetap dibatasi tanpa memblokir rekan sekantor;
 * - selain itu → per IP.
 * Token tidak sah/kedaluwarsa diperlakukan sebagai anonim (per IP), jadi token palsu tidak bisa
 * dipakai untuk membuat kuota baru.
 */
export function userOrIpTracker(verify: AccessTokenVerifier) {
  return async (req: Req): Promise<string> => {
    const header = req.headers?.authorization;
    const [scheme, token] = (typeof header === 'string' ? header : '').split(' ');
    if (scheme?.toLowerCase() === 'bearer' && token) {
      try {
        const { sub } = await verify(token);
        if (sub) return `u:${sub}`;
      } catch {
        // anonim
      }
    }
    const ip = clientIp(req);
    const credential = credentialOf(req.body);
    return credential ? `ip:${ip}|c:${digest(credential)}` : `ip:${ip}`;
  };
}
