import type { AccessTokenClaims, Permission, SessionUser } from '@hris/shared';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { accessTokenSecrets, serverEnv } from '../server-env';
import { type ApiRequestOptions, type ApiResult, apiRequest, clientIpFrom } from './api-client';
import { ACCESS_COOKIE } from './cookies';
import { verifyAccessToken } from './jwt';

export interface Session {
  accessToken: string;
  claims: AccessTokenClaims;
}

/** Baca & verifikasi sesi dari cookie (Data Access Layer). Null bila belum login. */
export async function getSession(): Promise<Session | null> {
  const accessToken = (await cookies()).get(ACCESS_COOKIE)?.value;
  const claims = await verifyAccessToken(accessToken, accessTokenSecrets());
  return claims && accessToken ? { accessToken, claims } : null;
}

/** Sesi wajib ada; bila tidak, arahkan ke halaman login. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}

/** Data pengguna lengkap dari API (nama, peran, izin terbaru). */
export async function getCurrentUser(): Promise<SessionUser> {
  const session = await requireSession();
  const result = await apiFetch<SessionUser>('/auth/me', {}, session);
  if (!result.ok) redirect('/login');
  return result.data;
}

export function can(claims: AccessTokenClaims, permission: Permission): boolean {
  return claims.perms.includes(permission);
}

/** Panggil API atas nama pengguna yang sedang login. */
export async function apiFetch<T>(
  path: string,
  options: Omit<ApiRequestOptions, 'accessToken' | 'clientIp' | 'requestId'> = {},
  session?: Session | null,
): Promise<ApiResult<T>> {
  const current = session ?? (await getSession());
  const incoming = await headers();
  return apiRequest<T>(path, {
    ...options,
    accessToken: current?.accessToken,
    clientIp: clientIpFrom(incoming),
    requestId: incoming.get('x-request-id'),
  });
}

/**
 * Panggil API dan kembalikan Response mentah (unduhan berkas, unggah multipart).
 * Melempar bila server tidak dapat dihubungi.
 */
export async function apiFetchRaw(
  path: string,
  init: { method?: string; body?: BodyInit } = {},
  session?: Session | null,
): Promise<Response> {
  const current = session ?? (await getSession());
  const incoming = await headers();
  const requestHeaders = new Headers();
  if (current) requestHeaders.set('Authorization', `Bearer ${current.accessToken}`);
  const ip = clientIpFrom(incoming);
  if (ip) requestHeaders.set('X-Forwarded-For', ip);
  const requestId = incoming.get('x-request-id');
  if (requestId) requestHeaders.set('X-Request-Id', requestId);
  return fetch(`${serverEnv().API_INTERNAL_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: requestHeaders,
    body: init.body,
    cache: 'no-store',
    signal: AbortSignal.timeout(60_000),
  });
}
