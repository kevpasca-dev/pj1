import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, resolveCompanySettings } from './constants';

describe('resolveCompanySettings', () => {
  it('memakai default bila kosong', () => {
    expect(resolveCompanySettings({})).toEqual(DEFAULT_SETTINGS);
    expect(resolveCompanySettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('menimpa nilai yang valid dan mengabaikan tipe yang salah', () => {
    const settings = resolveCompanySettings({
      auth: { deviceBindingEnabled: true, maxFailedLogin: 'lima' },
      geo: { defaultRadiusM: 300 },
      unknown: 1,
    });
    expect(settings.auth.deviceBindingEnabled).toBe(true);
    expect(settings.auth.maxFailedLogin).toBe(5);
    expect(settings.geo.defaultRadiusM).toBe(300);
    expect(settings).not.toHaveProperty('unknown');
  });
});
