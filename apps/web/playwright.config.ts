import { defineConfig, devices } from '@playwright/test';
import { FAKE_VIDEO, HQ, PORTS, WEB_URL, serverEnv } from './e2e/support/env';

/**
 * E2E browser (T-11.04): login, absensi (kamera palsu), cuti, persetujuan, laporan.
 * Butuh: DATABASE_URL (database uji yang sudah dimigrasi), Redis, dan build `apps/api` & `apps/web`
 * (`pnpm build`). Server API, web, dan S3 palsu dijalankan otomatis oleh `webServer`.
 */
const env = serverEnv();

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'e2e/.report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'e2e/.report' }]],
  use: {
    baseURL: WEB_URL,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    geolocation: { ...HQ, accuracy: 10 },
    permissions: ['geolocation', 'camera'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: [
            // Kamera palsu dari video pola uji sintetis (bukan wajah asli).
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_VIDEO}`,
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: `node e2e/support/fake-s3-server.mjs ${PORTS.s3}`,
      url: `http://127.0.0.1:${PORTS.s3}/health`,
      reuseExistingServer: false,
    },
    {
      command: 'node dist/main.js',
      cwd: '../api',
      url: `http://localhost:${PORTS.api}/api/v1/health`,
      env: env.api,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: `pnpm exec next start --port ${PORTS.web}`,
      url: `${WEB_URL}/login`,
      env: env.web,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
