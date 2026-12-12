import { getSession } from '@/lib/auth/session';
import { serverEnv } from '@/lib/server-env';

/**
 * Teruskan Server-Sent Events dari API ke browser. Token diambil dari cookie HttpOnly sehingga
 * tidak pernah terlihat oleh JavaScript klien; koneksi upstream putus saat browser menutupnya.
 */
export async function proxyEventStream(request: Request, apiPath: string): Promise<Response> {
  const session = await getSession();
  if (!session) return new Response('Silakan login terlebih dahulu', { status: 401 });

  let upstream: Response;
  try {
    upstream = await fetch(`${serverEnv().API_INTERNAL_URL}${apiPath}`, {
      headers: { Authorization: `Bearer ${session.accessToken}`, Accept: 'text/event-stream' },
      cache: 'no-store',
      signal: request.signal,
    });
  } catch {
    return new Response('Server tidak dapat dihubungi', { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    return new Response(await upstream.text().catch(() => ''), { status: upstream.status });
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
