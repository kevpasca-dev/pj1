import { z } from 'zod';

/** Konversi string env ("true"/"false"/"1"/"0") menjadi boolean. */
const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/**
 * Skema variabel lingkungan API. Aplikasi gagal start jika ada yang tidak valid,
 * sehingga kesalahan konfigurasi ketahuan sejak awal (fail fast).
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    /** Origin frontend yang diizinkan CORS, dipisah koma. */
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),

    SWAGGER_ENABLED: booleanFromString.default(true),

    /** URL aplikasi web, dipakai untuk tautan di email (reset password, undangan). */
    WEB_APP_URL: z.string().url().default('http://localhost:3000'),

    /**
     * Nilai Express "trust proxy": siapa yang boleh menentukan IP klien lewat X-Forwarded-For.
     * Default "loopback" karena web (BFF Next.js) dan reverse proxy berjalan di mesin yang sama.
     */
    TRUST_PROXY: z.string().default('loopback'),
    /** Batas umum per pengguna login (atau per IP untuk anonim) per menit, per rute. */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).default(120),
    /**
     * Plafon per alamat IP per menit, per rute. Karyawan satu kantor sering berbagi satu IP NAT;
     * naikkan untuk kantor besar (≈ 6 × jumlah karyawan yang absen pada menit yang sama).
     */
    RATE_LIMIT_IP_PER_MINUTE: z.coerce.number().int().min(60).default(1200),

    DATABASE_URL: z.string().url().startsWith('postgresql://'),
    /**
     * Ukuran pool koneksi DB per proses API (kosong = default `pg`, 10).
     * Isi 1 saat memakai PGlite-socket: multiplexer-nya tidak aman untuk transaksi paralel.
     */
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).optional(),
    REDIS_URL: z.string().url().startsWith('redis://'),
    /** Prefix semua kunci Redis (berguna bila satu Redis dipakai bersama). */
    REDIS_KEY_PREFIX: z.string().default('hris:'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET minimal 32 karakter'),
    /**
     * Secret lama saat rotasi (T-10.04): hanya untuk memverifikasi token yang terbit sebelum
     * rotasi. Hapus setelah masa berlaku access token terlama lewat.
     */
    JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32).optional(),
    /** Masa berlaku access token (detik). Default 15 menit. */
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
    /** Kunci HMAC untuk menyimpan hash refresh token & token reset password. */
    TOKEN_HASH_SECRET: z.string().min(32, 'TOKEN_HASH_SECRET minimal 32 karakter'),
    /** Masa berlaku refresh token (hari). Default 7 hari. */
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),

    S3_ENDPOINT: z.string().url(),
    S3_REGION: z.string().default('us-east-1'),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    S3_BUCKET_DOCUMENTS: z.string().default('hris-documents'),
    S3_BUCKET_ATTENDANCE: z.string().default('hris-attendance-photos'),

    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().default(1025),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().default('HRIS <no-reply@hris.local>'),
    /** "smtp" untuk pengiriman nyata; "memory" menyimpan email di memori (khusus test). */
    MAIL_TRANSPORT: z.enum(['smtp', 'memory']).default('smtp'),

    /** Kunci AES-256 (base64, 32 byte) untuk enkripsi embedding wajah (T-05.08). */
    FACE_EMBEDDING_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, {
      message: 'FACE_EMBEDDING_KEY harus 32 byte dalam base64',
    }),
    /** Kunci embedding lama saat rotasi: dipakai mendekripsi sampai `face:rotate-key` selesai. */
    FACE_EMBEDDING_KEY_PREVIOUS: z
      .string()
      .refine((value) => Buffer.from(value, 'base64').length === 32, {
        message: 'FACE_EMBEDDING_KEY_PREVIOUS harus 32 byte dalam base64',
      })
      .optional(),
    /**
     * Koneksi DB khusus modul wajah (T-10.10): peran yang boleh membaca `face_templates.embedding_enc`.
     * Kosong = memakai DATABASE_URL.
     */
    FACE_DATABASE_URL: z.string().url().startsWith('postgresql://').optional(),
    /**
     * Mesin wajah: "onnx" (model OpenCV Zoo di worker thread), "synthetic" (model palsu untuk
     * test/demo, dilarang di produksi), atau "off" (fitur wajah nonaktif).
     */
    FACE_ENGINE: z.enum(['onnx', 'synthetic', 'off']).default('onnx'),
    /** Folder berkas model ONNX (relatif terhadap folder kerja API). */
    FACE_MODEL_DIR: z.string().default('models/face'),
    /** Jumlah worker thread inferensi. */
    FACE_WORKERS: z.coerce.number().int().min(1).max(16).default(1),
    /** Thread ONNX Runtime per worker. */
    FACE_ONNX_THREADS: z.coerce.number().int().min(1).max(16).default(2),

    /** Job berulang absensi (tandai TIDAK_HADIR/LUPA_CHECKOUT, hapus foto lama). Matikan di test. */
    ATTENDANCE_JOBS: booleanFromString.default(true),
    /** Job saldo cuti bulanan (akrual & carry-over). Matikan di test. */
    LEAVE_JOBS: booleanFromString.default(true),
    /** Job pengingat absen masuk/pulang tiap 5 menit (T-08.05). Matikan di test. */
    NOTIFICATION_JOBS: booleanFromString.default(true),
    /** Kirim email notifikasi lewat antrean BullMQ; false = langsung (test). */
    MAIL_QUEUE: booleanFromString.default(true),
    /** Job retensi privasi harian (biometrik karyawan nonaktif, audit log lama). Matikan di test. */
    PRIVACY_JOBS: booleanFromString.default(true),
    /**
     * Peran proses (T-12.02): `all` = HTTP + worker antrean (pengembangan/test), `api` = HTTP saja,
     * `worker` = pemroses antrean saja (`node dist/worker.js`). Satu image untuk keduanya.
     */
    /** Token Bearer untuk GET /metrics (Prometheus). Kosong = endpoint metrik nonaktif. */
    METRICS_TOKEN: z.string().min(24).optional(),
    /** Sentry (T-12.06): kosong = nonaktif. */
    SENTRY_DSN: z.string().url().optional(),
    SENTRY_ENVIRONMENT: z.string().default('development'),
    SENTRY_RELEASE: z.string().optional(),
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.05),
    PROCESS_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    /** Port health check proses worker (hanya `dist/worker.js`). */
    WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(4001),

    /** Kunci VAPID Web Push (T-08.08); kosong = push nonaktif. Buat dengan `pnpm --filter @hris/api push:keys`. */
    VAPID_PUBLIC_KEY: z.string().min(20).optional(),
    VAPID_PRIVATE_KEY: z.string().min(20).optional(),
    VAPID_SUBJECT: z.string().default('mailto:admin@hris.local'),
  })
  .refine((env) => !(env.NODE_ENV === 'production' && env.FACE_ENGINE === 'synthetic'), {
    message: 'FACE_ENGINE=synthetic tidak boleh dipakai di produksi',
    path: ['FACE_ENGINE'],
  });

export type Env = z.infer<typeof envSchema>;

/** Dipakai ConfigModule.forRoot({ validate }) — melempar error yang mudah dibaca. */
/** Nilai kosong dianggap tidak diset (docker compose meneruskan `${X:-}` sebagai string kosong). */
function dropEmpty(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== ''));
}

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(dropEmpty(config));
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Konfigurasi environment tidak valid:\n${issues}`);
  }
  return result.data;
}
