import { proxyEventStream } from '@/lib/auth/sse-proxy';

/** Proxy SSE monitor absensi (T-06.15). */
export function GET(request: Request) {
  return proxyEventStream(request, '/attendance/stream');
}
