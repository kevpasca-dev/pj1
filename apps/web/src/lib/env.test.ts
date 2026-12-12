import { describe, expect, it } from 'vitest';
import { parsePublicEnv } from './env';

describe('parsePublicEnv', () => {
  it('memakai nilai default saat variabel tidak diset', () => {
    expect(parsePublicEnv({})).toEqual({
      NEXT_PUBLIC_API_URL: 'http://localhost:4000/api/v1',
      NEXT_PUBLIC_APP_NAME: 'HRIS Absensi',
    });
  });

  it('menolak URL API yang tidak valid', () => {
    expect(() => parsePublicEnv({ NEXT_PUBLIC_API_URL: 'bukan-url' })).toThrow(
      /NEXT_PUBLIC_API_URL/,
    );
  });
});
