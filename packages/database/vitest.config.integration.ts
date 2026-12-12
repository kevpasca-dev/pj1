import 'dotenv/config';
import { defineConfig } from 'vitest/config';

/** Test integrasi: butuh DATABASE_URL dengan migrasi yang sudah diterapkan. */
export default defineConfig({
  test: {
    include: ['src/**/*.itest.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Satu koneksi DB per file; hindari paralel agar data uji tidak saling ganggu.
    fileParallelism: false,
  },
});
