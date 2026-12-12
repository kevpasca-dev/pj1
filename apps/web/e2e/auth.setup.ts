import { test as setup } from '@playwright/test';
import { login, stateFile, type Who } from './support/fixture';

// Simpan sesi tiap peran sekali agar spesifikasi lain tidak mengulang login.
for (const who of ['staff', 'manager', 'hr'] as Who[]) {
  setup(`login ${who}`, async ({ page }) => {
    await login(page, who);
    await page.context().storageState({ path: stateFile(who) });
  });
}
