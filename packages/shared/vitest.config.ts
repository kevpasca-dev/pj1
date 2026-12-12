import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // T-11.01: logika bersama API & web (waktu/zona, saldo cuti, kualitas wajah, validasi
    // geofence/jadwal) wajib ≥ 80%.
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage',
      include: [
        'src/time.ts',
        'src/requests.ts',
        'src/attendance.ts',
        'src/face.ts',
        'src/constants.ts',
        'src/schemas/geo.ts',
        'src/schemas/scheduling.ts',
        'src/schemas/employees.ts',
      ],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
