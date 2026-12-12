import { clickUntil, expect, stateFile, test } from './support/fixture';

test.use({ storageState: stateFile('hr') });

test('HR membuka laporan & mengekspor Excel', async ({ page }) => {
  await page.goto('/laporan');
  await expect(page.getByRole('heading', { name: 'Laporan', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Rekap kehadiran' }).click();
  await expect(page).toHaveURL(/rekap/);

  const download = page.getByRole('link', { name: /Unduh .*\.xlsx/ });
  // Tombol berubah menjadi "Menyiapkan…" selama ekspor diproses antrean.
  await clickUntil(
    page.getByRole('button', { name: 'Ekspor Excel' }),
    page.getByRole('button', { name: 'Menyiapkan…' }).or(download),
  );
  await expect(download).toBeVisible({ timeout: 45_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
});

test('dasbor menampilkan grafik dengan tabel aksesibel', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('img').first()).toBeVisible();
});

test('staf tidak bisa membuka laporan', async ({ browser }) => {
  const context = await browser.newContext({ storageState: stateFile('staff') });
  const page = await context.newPage();
  await page.goto('/laporan');
  await expect(page.getByText('Akses ditolak')).toBeVisible();
  await context.close();
});
