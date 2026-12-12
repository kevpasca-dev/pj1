import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * T-11.02: database & Redis uji lewat Testcontainers (butuh Docker).
 *
 * - `TESTCONTAINERS=1`  → selalu jalankan kontainer `pgvector/pgvector:pg16` + `redis:7-alpine`,
 *   terapkan migrasi, dan arahkan `DATABASE_URL`/`REDIS_URL` ke sana.
 * - `TESTCONTAINERS=0`  → tidak pernah; pakai `DATABASE_URL`/`REDIS_URL` yang ada (CI service
 *   container, PGlite lokal).
 * - tidak diset         → kontainer hanya bila `DATABASE_URL` kosong; bila Docker tidak tersedia,
 *   kembali ke nilai bawaan `test/setup-env.ts` dengan peringatan.
 *
 * Env yang diubah di sini diwarisi worker Vitest (dibuat setelah globalSetup).
 */
export default async function setup() {
  const mode = process.env.TESTCONTAINERS;
  const forced = mode === '1' || mode === 'true';
  if (!forced && (mode === '0' || mode === 'false' || process.env.DATABASE_URL)) return;

  let stop: (() => Promise<void>) | undefined;
  try {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    const { GenericContainer, Wait } = await import('testcontainers');
    const [postgres, redis] = await Promise.all([
      new PostgreSqlContainer('pgvector/pgvector:pg16')
        .withDatabase('hris_test')
        .withUsername('hris')
        .withPassword('hris_test_password')
        .start(),
      new GenericContainer('redis:7-alpine')
        .withExposedPorts(6379)
        .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
        .start(),
    ]);
    stop = async () => {
      await Promise.allSettled([postgres.stop(), redis.stop()]);
    };
    // Testcontainers memberi `postgres://…`; validasi env API mewajibkan `postgresql://`.
    process.env.DATABASE_URL = postgres
      .getConnectionUri()
      .replace(/^postgres:\/\//, 'postgresql://');
    process.env.REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  } catch (error) {
    if (forced) throw error;
    console.warn(
      `[e2e] Testcontainers tidak tersedia (${(error as Error).message}); memakai DATABASE_URL bawaan.`,
    );
    return;
  }

  // Migrasi memakai CLI Prisma paket database (sama dengan `pnpm db:deploy`).
  execFileSync('pnpm', ['--filter', '@hris/database', 'db:deploy'], {
    cwd: resolve(import.meta.dirname, '../../..'),
    env: process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  console.info('[e2e] Testcontainers siap: PostgreSQL (pgvector) & Redis.');
  return stop;
}
