import { clickUntil, expect, stateFile, test } from './support/fixture';

test.use({ storageState: stateFile('staff') });

test('absen cadangan PIN + selfie dari kamera palsu', async ({ page, fx }) => {
  await page.goto('/absensi');
  await expect(page.getByRole('heading', { name: 'Check-in' })).toBeVisible();
  // Staf belum mendaftarkan wajah → metode cadangan.
  const fallbackTab = page.getByRole('button', { name: 'Cadangan (PIN/QR)' });
  if (await fallbackTab.isVisible()) await fallbackTab.click();
  await page.getByRole('radio', { name: 'PIN + selfie' }).click();
  await page.getByLabel('PIN absen').fill(fx.pin);

  const takeSelfie = page.getByRole('button', { name: 'Ambil selfie' });
  await clickUntil(page.getByRole('button', { name: 'Nyalakan kamera selfie' }), takeSelfie);
  await takeSelfie.click();
  await expect(page.getByRole('img', { name: 'Selfie' })).toBeVisible();
  await page.getByLabel('Keterangan (opsional)').fill('Uji E2E kamera palsu');
  await page.getByRole('button', { name: 'Kirim check-in cadangan' }).click();

  const result = page.getByRole('status').filter({ hasText: 'Masuk' });
  await expect(result).toBeVisible();
  await expect(result).toContainText('PIN');
  // Absen cadangan selalu menunggu tinjauan atasan/HR.
  await expect(result).toHaveClass(/amber/);
});
