import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

/**
 * Konfigurasi bersama E2E browser (T-11.04). Port sengaja berbeda dari `pnpm dev`
 * (3000/4000) agar tidak bentrok dengan server pengembangan yang sedang jalan.
 */
export const PORTS = { web: 3100, api: 4100, s3: 4199 } as const;
export const WEB_URL = `http://localhost:${PORTS.web}`;
export const API_URL = `http://localhost:${PORTS.api}/api/v1`;
// Playwright dijalankan dari apps/web (paket CJS: tanpa import.meta).
export const E2E_DIR = resolve(process.cwd(), 'e2e');
export const STATE_DIR = resolve(E2E_DIR, '.state');
export const FIXTURE_FILE = resolve(STATE_DIR, 'fixture.json');
export const FAKE_VIDEO = resolve(STATE_DIR, 'kamera-sintetis.y4m');
/** Lokasi kantor uji (dipakai fixture & geolokasi browser). */
export const HQ = { latitude: -6.175392, longitude: 106.827153 } as const;

/**
 * Secret acak per run. Disimpan di env proses utama agar worker Playwright (yang memuat ulang
 * config) dan server yang dijalankan `webServer` memakai nilai yang sama.
 */
function secret(name: string, bytes: number, encoding: BufferEncoding = 'base64url') {
  process.env[name] ??= randomBytes(bytes).toString(encoding);
  return process.env[name]!;
}

export function serverEnv() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL wajib diisi untuk E2E browser (database uji yang sudah dimigrasi, mis. PGlite).',
    );
  }
  const jwt = secret('E2E_JWT_ACCESS_SECRET', 48);
  const api: Record<string, string> = {
    NODE_ENV: 'development',
    PORT: String(PORTS.api),
    LOG_LEVEL: 'warn',
    CORS_ORIGINS: WEB_URL,
    WEB_APP_URL: WEB_URL,
    SWAGGER_ENABLED: 'false',
    DATABASE_URL: databaseUrl,
    FACE_DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '5',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    REDIS_KEY_PREFIX: 'hris-e2e-browser:',
    JWT_ACCESS_SECRET: jwt,
    TOKEN_HASH_SECRET: secret('E2E_TOKEN_HASH_SECRET', 48),
    FACE_EMBEDDING_KEY: secret('E2E_FACE_EMBEDDING_KEY', 32, 'base64'),
    S3_ENDPOINT: `http://127.0.0.1:${PORTS.s3}`,
    S3_ACCESS_KEY: 'e2e',
    S3_SECRET_KEY: 'e2e-secret-key',
    MAIL_TRANSPORT: 'memory',
    MAIL_QUEUE: 'false',
    // Mesin wajah sintetis: kamera palsu berisi pola uji, BUKAN foto wajah.
    FACE_ENGINE: 'synthetic',
    ATTENDANCE_JOBS: 'false',
    LEAVE_JOBS: 'false',
    NOTIFICATION_JOBS: 'false',
    PRIVACY_JOBS: 'false',
  };
  const web: Record<string, string> = {
    NODE_ENV: 'production',
    API_INTERNAL_URL: API_URL,
    NEXT_PUBLIC_API_URL: API_URL,
    JWT_ACCESS_SECRET: jwt,
  };
  return { api, web };
}
