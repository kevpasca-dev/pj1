import type { LoginResponse } from '@hris/shared';
import { type NextRequest, NextResponse } from 'next/server';
import { apiRequest, clientIpFrom } from './lib/auth/api-client';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  writeSessionCookies,
} from './lib/auth/cookies';
import { verifyAccessToken } from './lib/auth/jwt';
import { homePathFor, isPublicPath } from './lib/auth/routes';
import { buildCsp } from './lib/security-headers';
import { accessTokenSecrets, serverEnv } from './lib/server-env';

/** Refresh lebih awal bila access token tersisa < 30 detik. */
const REFRESH_LEEWAY_SECONDS = 30;

/**
 * Proxy (pengganti middleware di Next.js 16) — T-02.10:
 * 1. Access token valid → lanjut.
 * 2. Kedaluwarsa tapi ada refresh token → rotasi di API, cookie diperbarui pada response
 *    DAN pada request yang diteruskan, sehingga Server Component langsung melihat token baru.
 * 3. Tidak ada sesi → halaman terlindungi diarahkan ke /login?next=..., BFF dijawab 401.
 *
 * Ini hanya lapisan kenyamanan; otorisasi sebenarnya tetap di API & di setiap Server Action.
 */
async function handle(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const isBff = pathname.startsWith('/bff/');
  const isPublic = isPublicPath(pathname);
  const secret = accessTokenSecrets();

  const claims = await verifyAccessToken(
    request.cookies.get(ACCESS_COOKIE)?.value,
    secret,
    REFRESH_LEEWAY_SECONDS,
  );
  if (claims) {
    if (pathname === '/login' || pathname === '/') {
      return NextResponse.redirect(new URL(homePathFor(claims.role), request.url));
    }
    return NextResponse.next();
  }

  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;
  let refreshRejected = false;
  if (refreshToken) {
    const result = await apiRequest<LoginResponse>('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
      clientIp: clientIpFrom(request.headers),
    });
    if (result.ok) {
      if (pathname === '/login' || pathname === '/') {
        const response = NextResponse.redirect(
          new URL(homePathFor(result.data.user.role), request.url),
        );
        writeSessionCookies(response.cookies, result.data);
        return response;
      }
      // Teruskan token baru ke render saat ini lewat header Cookie request.
      request.cookies.set(ACCESS_COOKIE, result.data.accessToken);
      request.cookies.set(REFRESH_COOKIE, result.data.refreshToken);
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set('cookie', request.cookies.toString());
      const response = NextResponse.next({ request: { headers: requestHeaders } });
      writeSessionCookies(response.cookies, result.data);
      return response;
    }
    // 401 = sesi benar-benar berakhir. Error lain (API mati) → cookie dipertahankan.
    refreshRejected = result.status === 401;
  }

  let response: NextResponse;
  if (isPublic) {
    response = NextResponse.next();
  } else if (isBff) {
    response = NextResponse.json(
      {
        success: false,
        error: {
          statusCode: 401,
          code: 'UNAUTHENTICATED',
          message: 'Sesi berakhir, silakan login kembali',
        },
      },
      { status: 401 },
    );
  } else {
    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') loginUrl.searchParams.set('next', `${pathname}${search}`);
    response = NextResponse.redirect(loginUrl);
  }
  if (refreshRejected) clearSessionCookies(response.cookies);
  return response;
}

/** Tambahkan CSP (T-10.02) ke setiap response halaman/BFF. */
export async function proxy(request: NextRequest) {
  const response = await handle(request);
  const env = serverEnv();
  if (env.CSP_MODE !== 'off') {
    const https =
      request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
    response.headers.set(
      env.CSP_MODE === 'report-only'
        ? 'Content-Security-Policy-Report-Only'
        : 'Content-Security-Policy',
      buildCsp({
        dev: env.NODE_ENV === 'development',
        // Dev: S3 lokal (SeaweedFS) bawaan docker-compose bila tidak diset.
        storageOrigin:
          env.STORAGE_PUBLIC_ORIGIN ??
          (env.NODE_ENV === 'development' ? 'http://localhost:9000' : undefined),
        https,
      }),
    );
  }
  return response;
}

export const config = {
  // Lewati aset statis & file publik.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|sw\\.js|offline\\.html|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)',
  ],
};
