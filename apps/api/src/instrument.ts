/**
 * Inisialisasi Sentry (T-12.06). Dimuat SEBELUM aplikasi agar instrumentasi http/express/pg aktif:
 *   node --import ./dist/instrument.js dist/main.js
 * Tanpa SENTRY_DSN tidak melakukan apa pun.
 */
import * as Sentry from '@sentry/nestjs';
import { redact } from './audit/redact.js';

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? 'production',
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.05),
    // Data pribadi & biometrik tidak dikirim (UU PDP): tanpa cookie, body, query, atau info pengguna
    // otomatis; header hanya yang aman.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      httpHeaders: { allow: ['user-agent', 'content-type', 'content-length', 'x-request-id'] },
    },
    beforeSend(event) {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        if (event.request.headers) {
          event.request.headers = redact(event.request.headers) as Record<string, string>;
        }
      }
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
  });
}
