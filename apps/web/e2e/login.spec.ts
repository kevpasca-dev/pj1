import { expect, login, test } from './support/fixture';

test.describe('login', () => {
  test('password salah ditolak dengan pesan', async ({ page, fx }) => {
    await page.goto('/login');
    await page.getByLabel('Email atau NIK').fill(fx.users.staff.email);
    await page.getByLabel('Password', { exact: true }).fill(`${fx.password}-salah`);
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('halaman terlindungi mengarah ke login', async ({ page }) => {
    await page.goto('/absensi');
    await expect(page).toHaveURL(/\/login/);
  });

  test('login berhasil lalu keluar', async ({ page, fx }) => {
    await login(page, 'staff');
    await expect(page.getByText(fx.users.staff.name).first()).toBeVisible();
    await page.getByText(fx.users.staff.name).first().click();
    await page.getByRole('button', { name: 'Keluar', exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
