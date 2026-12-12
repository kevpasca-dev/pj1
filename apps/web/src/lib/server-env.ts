import { z } from 'zod';

/**
 * Variabel lingkungan khusus server (tidak pernah dikirim ke browser).
 * Jangan import file ini dari Client Component.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** URL API yang dipanggil dari server Next.js (BFF). */
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000/api/v1'),
  /** Harus sama dengan JWT_ACCESS_SECRET di API; dipakai memverifikasi access token di proxy. */
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET minimal 32 karakter'),
  /** Sama dengan JWT_ACCESS_SECRET_PREVIOUS di API selama rotasi kunci (T-10.04). */
  JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32).optional(),
  /**
   * Origin object storage publik (mis. https://files.contoh.id) untuk CSP: unggah dokumen
   * lewat presigned URL & menampilkan foto bukti absen. Kosong = hanya origin aplikasi.
   */
  STORAGE_PUBLIC_ORIGIN: z.string().url().optional(),
  /** "report-only" untuk uji coba CSP tanpa memblokir (T-10.02). */
  CSP_MODE: z.enum(['enforce', 'report-only', 'off']).default('enforce'),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  // Nilai kosong = tidak diset (docker compose meneruskan `${X:-}` sebagai string kosong).
  const parsed = serverEnvSchema.safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')),
  );
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Konfigurasi environment web tidak valid:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Secret verifikasi access token: aktif lalu (opsional) secret lama saat rotasi. */
export function accessTokenSecrets(): string[] {
  const env = serverEnv();
  return [
    env.JWT_ACCESS_SECRET,
    ...(env.JWT_ACCESS_SECRET_PREVIOUS ? [env.JWT_ACCESS_SECRET_PREVIOUS] : []),
  ];
}
