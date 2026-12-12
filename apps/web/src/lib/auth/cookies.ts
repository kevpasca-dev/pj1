import type { AuthTokens } from '@hris/shared';

export const ACCESS_COOKIE = 'hris_at';
export const REFRESH_COOKIE = 'hris_rt';

/** Antarmuka minimal yang dimiliki `cookies()` (next/headers) maupun `NextResponse.cookies`. */
export interface CookieWriter {
  set(name: string, value: string, options: CookieOptions): unknown;
  delete(name: string): unknown;
}

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  path?: string;
  expires?: Date;
  maxAge?: number;
}

/**
 * Cookie "Secure" (hanya lewat HTTPS). Default aktif di produksi; set SESSION_COOKIE_SECURE=false
 * hanya bila aplikasi terpaksa diakses lewat HTTP biasa (mis. uji coba di jaringan internal).
 */
function secureCookies(): boolean {
  const flag = process.env.SESSION_COOKIE_SECURE;
  if (flag === 'true' || flag === 'false') return flag === 'true';
  return process.env.NODE_ENV === 'production';
}

const baseOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: secureCookies(),
  sameSite: 'lax',
  path: '/',
});

/**
 * Simpan token di cookie HttpOnly milik origin web (pola BFF): JavaScript di browser
 * tidak pernah memegang token, sehingga XSS tidak bisa mencurinya.
 */
export function writeSessionCookies(store: CookieWriter, tokens: AuthTokens): void {
  store.set(ACCESS_COOKIE, tokens.accessToken, {
    ...baseOptions(),
    expires: new Date(tokens.accessTokenExpiresAt),
  });
  store.set(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseOptions(),
    expires: new Date(tokens.refreshTokenExpiresAt),
  });
}

export function clearSessionCookies(store: CookieWriter): void {
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}
