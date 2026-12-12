import type { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { AccessRevocationService } from './access-revocation.service.js';

function setup(get: () => Promise<string | null>) {
  const redis = { get: vi.fn(get), set: vi.fn(async () => 'OK'), del: vi.fn(async () => 1) };
  const config = { get: () => 900 } as unknown as ConfigService<Env, true>;
  return { redis, service: new AccessRevocationService(redis as unknown as Redis, config) };
}

describe('AccessRevocationService', () => {
  it('token yang terbit sebelum/pada pencabutan ditolak, sesudahnya diterima', async () => {
    const { service } = setup(async () => '1000');
    expect(await service.isRevoked('u', 999)).toBe(true);
    expect(await service.isRevoked('u', 1000)).toBe(true);
    expect(await service.isRevoked('u', 1001)).toBe(false);
  });

  it('tanpa catatan → tidak dicabut; Redis error → tidak mengunci pengguna', async () => {
    expect(await setup(async () => null).service.isRevoked('u', 1)).toBe(false);
    expect(
      await setup(async () => Promise.reject(new Error('down'))).service.isRevoked('u', 1),
    ).toBe(false);
  });

  it('revokeUser menyimpan detik pencabutan dengan TTL masa token', async () => {
    const { redis, service } = setup(async () => null);
    await service.revokeUser('u');
    expect(redis.set).toHaveBeenCalledWith(
      'revoked-user:u',
      expect.stringMatching(/^\d+$/),
      'EX',
      960,
    );
  });
});
