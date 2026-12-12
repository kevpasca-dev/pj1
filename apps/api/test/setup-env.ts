/**
 * Environment untuk e2e test. Dijalankan sebelum file test diimpor, karena
 * ConfigModule.forRoot() memvalidasi env saat AppModule dimuat.
 * Variabel yang sudah diset (mis. oleh CI) tidak ditimpa.
 */
const testEnv: Record<string, string> = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://hris:hris_dev_password@localhost:5432/hris_test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  // Kunci lama selama masa rotasi (T-10.04): token bertanda kid-nya masih diterima.
  JWT_ACCESS_SECRET_PREVIOUS: 'p'.repeat(32),
  TOKEN_HASH_SECRET: 'y'.repeat(32),
  MAIL_TRANSPORT: 'memory',
  REDIS_KEY_PREFIX: `hris-test-${process.pid}-${Date.now()}:`,
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'test',
  S3_SECRET_KEY: 'test',
  FACE_EMBEDDING_KEY: Buffer.alloc(32, 7).toString('base64'),
  FACE_ENGINE: 'synthetic',
  ATTENDANCE_JOBS: 'false',
  LEAVE_JOBS: 'false',
  PRIVACY_JOBS: 'false',
  NOTIFICATION_JOBS: 'false',
  MAIL_QUEUE: 'false',
  METRICS_TOKEN: 'metrik-uji-'.padEnd(32, 'm'),
  // Kunci tiruan: e2e memakai pengirim push palsu (tidak ada enkripsi sungguhan).
  VAPID_PUBLIC_KEY: 'test-vapid-public-key-0000000000',
  VAPID_PRIVATE_KEY: 'test-vapid-private-key-000000000',
};

for (const [key, value] of Object.entries(testEnv)) {
  process.env[key] ??= value;
}
