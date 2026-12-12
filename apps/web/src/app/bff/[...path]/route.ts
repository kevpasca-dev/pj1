import type { NextRequest } from 'next/server';
import { apiFetch, getSession } from '@/lib/auth/session';

/**
 * BFF untuk Client Component: /bff/<path> → API /<path> dengan access token dari cookie
 * HttpOnly. Token sudah diperbarui oleh proxy.ts bila perlu.
 */
async function handle(request: NextRequest, context: RouteContext<'/bff/[...path]'>) {
  // Lindungi dari CSRF: request yang mengubah data wajib berasal dari origin yang sama.
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (!origin || origin !== request.nextUrl.origin) {
      return Response.json(
        {
          success: false,
          error: { statusCode: 403, code: 'INVALID_ORIGIN', message: 'Origin tidak diizinkan' },
        },
        { status: 403 },
      );
    }
  }

  const session = await getSession();
  if (!session) {
    return Response.json(
      {
        success: false,
        error: {
          statusCode: 401,
          code: 'UNAUTHENTICATED',
          message: 'Silakan login terlebih dahulu',
        },
      },
      { status: 401 },
    );
  }

  const { path } = await context.params;
  const target = `/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`;
  const body =
    request.method === 'GET' || request.method === 'DELETE'
      ? undefined
      : await request.json().catch(() => undefined);
  const result = await apiFetch<unknown>(
    target,
    { method: request.method as 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', body },
    session,
  );

  if (result.status === 204) return new Response(null, { status: 204 });
  return Response.json(
    result.ok
      ? { success: true, data: result.data, ...(result.meta && { meta: result.meta }) }
      : { success: false, error: result.error },
    { status: result.status },
  );
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
