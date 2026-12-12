import type { ApiError, ApiSuccess } from '@hris/shared';
import { serverEnv } from '../server-env';

export type ApiResult<T> =
  | { ok: true; status: number; data: T; meta?: ApiSuccess<T>['meta'] }
  | { ok: false; status: number; error: ApiError['error'] };

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  accessToken?: string;
  /** IP klien asli (diteruskan sebagai X-Forwarded-For untuk rate limit & log API). */
  clientIp?: string | null;
  requestId?: string | null;
}

const NETWORK_ERROR: ApiError['error'] = {
  statusCode: 503,
  code: 'API_UNREACHABLE',
  message: 'Server tidak dapat dihubungi. Coba lagi beberapa saat.',
};

/** Panggil API dari server Next.js. Tidak pernah melempar error jaringan/format. */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResult<T>> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.accessToken) headers.set('Authorization', `Bearer ${options.accessToken}`);
  if (options.clientIp) headers.set('X-Forwarded-For', options.clientIp);
  if (options.requestId) headers.set('X-Request-Id', options.requestId);

  let response: Response;
  try {
    response = await fetch(`${serverEnv().API_INTERNAL_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, status: 503, error: NETWORK_ERROR };
  }

  if (response.status === 204) return { ok: true, status: 204, data: undefined as T };

  let json: ApiSuccess<T> | ApiError;
  try {
    json = (await response.json()) as ApiSuccess<T> | ApiError;
  } catch {
    return {
      ok: false,
      status: response.status,
      error: {
        statusCode: response.status,
        code: 'INVALID_RESPONSE',
        message: 'Respons server tidak valid',
      },
    };
  }
  if (json.success) return { ok: true, status: response.status, data: json.data, meta: json.meta };
  return { ok: false, status: response.status, error: json.error };
}

/**
 * Ambil IP klien dari X-Forwarded-For. Hanya entri paling kanan yang dipakai: entri itu
 * ditambahkan oleh proxy terdekat; entri lain bisa dipalsukan klien.
 * Di produksi reverse proxy wajib menimpa/menambahkan header ini.
 */
export function clientIpFrom(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for');
  if (!forwarded) return null;
  const last = forwarded.split(',').at(-1)?.trim();
  return last && /^[0-9a-fA-F:.]{2,45}$/.test(last) ? last : null;
}
