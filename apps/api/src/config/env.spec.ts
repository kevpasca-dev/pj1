import { validateEnv } from './env.js';

const validEnv = {
  DATABASE_URL: 'postgresql://hris:secret@localhost:5432/hris',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  TOKEN_HASH_SECRET: 'b'.repeat(32),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'minio',
  S3_SECRET_KEY: 'minio-secret',
  FACE_EMBEDDING_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('validateEnv', () => {
  it('menerapkan nilai default', () => {
    const env = validateEnv(validEnv);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000']);
  });

  it('nilai kosong dari docker compose dianggap tidak diset', () => {
    const env = validateEnv({
      ...validEnv,
      SENTRY_DSN: '',
      METRICS_TOKEN: '',
      JWT_ACCESS_SECRET_PREVIOUS: '',
      LOG_LEVEL: '',
    });
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.METRICS_TOKEN).toBeUndefined();
    expect(env.JWT_ACCESS_SECRET_PREVIOUS).toBeUndefined();
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.PROCESS_ROLE).toBe('all');
  });

  it('memecah CORS_ORIGINS dan mengonversi boolean', () => {
    const env = validateEnv({
      ...validEnv,
      CORS_ORIGINS: 'http://a.test, http://b.test',
      SWAGGER_ENABLED: 'false',
      PORT: '8080',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(env.SWAGGER_ENABLED).toBe(false);
    expect(env.PORT).toBe(8080);
  });

  it('gagal dengan pesan jelas jika variabel wajib hilang', () => {
    const { DATABASE_URL: _omit, ...withoutDb } = validEnv;
    expect(() => validateEnv(withoutDb)).toThrow(/DATABASE_URL/);
  });

  it('menolak JWT secret yang terlalu pendek', () => {
    expect(() => validateEnv({ ...validEnv, JWT_ACCESS_SECRET: 'pendek' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('menolak kunci embedding yang bukan 32 byte', () => {
    expect(() =>
      validateEnv({ ...validEnv, FACE_EMBEDDING_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/FACE_EMBEDDING_KEY/);
  });
});
