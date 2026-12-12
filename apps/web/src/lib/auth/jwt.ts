import type { AccessTokenClaims } from '@hris/shared';
import { decodeProtectedHeader, jwtVerify } from 'jose';

const ISSUER = 'hris-api';
const AUDIENCE = 'hris';

interface Key {
  kid: string;
  bytes: Uint8Array;
}
const keyCache = new Map<string, Promise<Key>>();

/** kid = 16 hex pertama SHA-256 secret (sama dengan `jwtKeyId` di API). */
function keyFor(secret: string): Promise<Key> {
  let key = keyCache.get(secret);
  if (!key) {
    const bytes = new TextEncoder().encode(secret);
    key = crypto.subtle.digest('SHA-256', bytes).then((digest) => ({
      bytes,
      kid: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 16),
    }));
    keyCache.set(secret, key);
  }
  return key;
}

/** Pilih secret sesuai `kid` header; token lama tanpa kid memakai secret aktif (pertama). */
async function selectKey(token: string, secrets: readonly string[]): Promise<Uint8Array | null> {
  const keys = await Promise.all(secrets.map(keyFor));
  const { kid } = decodeProtectedHeader(token);
  if (kid === undefined) return keys[0]?.bytes ?? null;
  return keys.find((k) => k.kid === kid)?.bytes ?? null;
}

/**
 * Verifikasi access token (HS256, issuer & audience sama dengan API).
 * Mengembalikan null bila tidak valid atau kedaluwarsa.
 * `clockSkewSeconds` > 0 menganggap token yang hampir habis sebagai kedaluwarsa,
 * agar proxy me-refresh lebih awal dan request ke API tidak gagal di tengah jalan.
 */
export async function verifyAccessToken(
  token: string | undefined,
  secret: string | readonly string[],
  clockSkewSeconds = 0,
): Promise<AccessTokenClaims | null> {
  if (!token) return null;
  try {
    const key = await selectKey(token, typeof secret === 'string' ? [secret] : secret);
    if (!key) return null;
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    const claims = payload as unknown as AccessTokenClaims;
    if (clockSkewSeconds > 0 && claims.exp - clockSkewSeconds <= Date.now() / 1000) return null;
    return claims;
  } catch {
    return null;
  }
}
