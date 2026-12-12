import { expect, stateFile, test } from './support/fixture';

/** Tanggal (YYYY-MM-DD) n hari dari sekarang. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test.describe.serial('cuti → persetujuan atasan', () => {
  const start = inDays(21);
  const end = inDays(22);
  const reason = `Uji E2E izin ${Date.now()}`;

  test('staf mengajukan izin', async ({ browser, fx }) => {
    const context = await browser.newContext({ storageState: stateFile('staff') });
    const page = await context.newPage();
    await page.goto('/pengajuan/cuti');
    await page.getByLabel('Jenis').selectOption({ label: fx.leaveTypeName });
    await page.getByLabel('Tanggal mulai').fill(start);
    await page.getByLabel('Tanggal selesai').fill(end);
    await page.getByLabel('Alasan').fill(reason);
    await page.getByRole('button', { name: 'Kirim pengajuan' }).click();
    await expect(page).toHaveURL(/\/pengajuan\?tab=cuti/);
    await expect(page.getByText(fx.leaveTypeName).first()).toBeVisible();
    await context.close();
  });

  test('manajer menyetujui dari antrean persetujuan', async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('manager') });
    const page = await context.newPage();
    await page.goto('/tim/persetujuan');
    const row = page.getByRole('listitem').filter({ hasText: reason });
    await expect(row.first()).toBeVisible();
    await row.first().getByRole('button', { name: 'Setujui' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Catatan').fill('Disetujui (uji E2E)');
    await dialog.getByRole('button', { name: 'Setujui' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('listitem').filter({ hasText: reason })).toHaveCount(0);
    await context.close();
  });

  test('staf melihat status disetujui', async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('staff') });
    const page = await context.newPage();
    await page.goto('/pengajuan?tab=cuti');
    await expect(page.getByText('Disetujui').first()).toBeVisible();
    await context.close();
  });
});
