import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
    // T-11.01: logika inti (status absensi, geofence, jadwal, saldo/approval, pencocokan wajah)
    // wajib ≥ 80%. Lapisan service/DB diuji lewat e2e (`test:e2e`). `pnpm test:coverage`.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      include: [
        'src/attendance/attendance-core.ts',
        'src/attendance/liveness.ts',
        'src/scheduling/geofence.service.ts',
        'src/scheduling/schedule-core.ts',
        'src/requests/request-core.ts',
        'src/reports/report-core.ts',
        'src/face/core/**/*.ts',
        'src/face/face-crypto.service.ts',
        'src/face/face-gallery.service.ts',
        'src/face/face-key-rotation.ts',
        'src/audit/redact.ts',
        'src/common/file-signature.ts',
        'src/common/spreadsheet.ts',
      ],
      exclude: ['src/**/*.spec.ts'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
