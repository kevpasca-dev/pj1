import { proxyEventStream } from '@/lib/auth/sse-proxy';

/** Proxy SSE notifikasi baru milik pengguna yang login (T-08.03). */
export function GET(request: Request) {
  return proxyEventStream(request, '/notifications/stream');
}
