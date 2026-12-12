import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    // Testcontainers opsional (T-11.02), lihat test/global-setup.ts.
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    // Semua file berbagi satu database & Redis: jalankan berurutan agar deterministik
    // (dan aman untuk PGlite, yang multiplexer-nya tidak tahan koneksi paralel).
    fileParallelism: false,
  },
});
