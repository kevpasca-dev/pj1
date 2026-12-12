import { readFileSync } from 'node:fs';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import type { E2EFixture } from '../global-setup';
import { FIXTURE_FILE } from './env';

export type Who = keyof E2EFixture['users'];

export function readFixture(): E2EFixture {
  return JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as E2EFixture;
}

export const stateFile = (who: Who) => `e2e/.state/${who}.json`;

/** Login lewat form (password dibaca dari berkas fixture, tidak pernah dicetak). */
export async function login(page: Page, who: Who) {
  const fx = readFixture();
  await page.goto('/login');
  await page.getByLabel('Email atau NIK').fill(fx.users[who].email);
  await page.getByLabel('Password', { exact: true }).fill(fx.password);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * Semua uji: blokir permintaan ke luar localhost (CDN MediaPipe, tile peta) agar deterministik
 * dan tidak bergantung internet. Deteksi wajah di browser jatuh ke mode manual.
 */
export const test = base.extend<{ fx: E2EFixture }>({
  fx: async ({}, use) => use(readFixture()),
  context: async ({ context }, use) => {
    await context.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
    await use(context);
  },
});
export { expect };

/**
 * Klik tombol klien (onClick) yang sudah dirender server: sebelum React terhidrasi klik tidak
 * berefek, jadi ulangi sampai `effect` terlihat.
 */
export async function clickUntil(button: Locator, effect: Locator, timeout = 30_000) {
  await expect(async () => {
    if (!(await effect.isVisible())) await button.click({ timeout: 2_000 });
    await expect(effect).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout });
}
