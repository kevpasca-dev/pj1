import type { Instrumentation } from 'next';

/**
 * Sentry sisi server web (T-12.06): error di Server Component, Server Action, dan Route Handler.
 * Aktif hanya bila SENTRY_DSN diisi saat runtime. Sengaja tanpa SDK di browser: tidak perlu
 * melonggarkan CSP dan tidak ada data perangkat/kamera karyawan yang terkirim ke pihak ketiga.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || !process.env.SENTRY_DSN) return;
  const Sentry = await import('@sentry/nextjs');
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT ?? 'production',
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.05),
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      httpHeaders: { allow: ['user-agent', 'content-type', 'x-request-id'] },
    },
  });
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import('@sentry/nextjs');
  Sentry.captureRequestError(...args);
};
