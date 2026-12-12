import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { jwtKeyId, TokenService } from './token.service.js';

const OLD = 'o'.repeat(32);
const NEW = 'n'.repeat(32);

function service(current: string, previous?: string) {
  const values: Record<string, unknown> = {
    JWT_ACCESS_SECRET: current,
    JWT_ACCESS_SECRET_PREVIOUS: previous,
    JWT_ACCESS_TTL_SECONDS: 900,
    TOKEN_HASH_SECRET: 'h'.repeat(32),
    REFRESH_TOKEN_TTL_DAYS: 30,
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService<Env, true>;
  return new TokenService(new JwtService(), config);
}

const subject = {
  id: '01950000-0000-7000-8000-000000000001',
  email: 'a@b.c',
  role: 'EMPLOYEE',
  permissions: [],
  employeeId: null,
  companyId: null,
  deviceId: null,
} as unknown as Parameters<TokenService['signAccessToken']>[0];

const header = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()) as { kid?: string };

describe('rotasi kunci JWT (T-10.04)', () => {
  it('kid = 16 hex pertama SHA-256 secret (sama dengan web)', () => {
    expect(jwtKeyId(NEW)).toMatch(/^[0-9a-f]{16}$/);
    expect(jwtKeyId(NEW)).not.toBe(jwtKeyId(OLD));
  });

  it('token lama tetap valid selama masa rotasi, lalu ditolak', async () => {
    const { token } = await service(OLD).signAccessToken(subject);
    expect(header(token).kid).toBe(jwtKeyId(OLD));

    const rotating = service(NEW, OLD);
    await expect(rotating.verifyAccessToken(token)).resolves.toMatchObject({ sub: subject.id });
    const fresh = (await rotating.signAccessToken(subject)).token;
    expect(header(fresh).kid).toBe(jwtKeyId(NEW));

    const rotated = service(NEW);
    await expect(rotated.verifyAccessToken(token)).rejects.toMatchObject({
      name: 'JsonWebTokenError',
    });
    await expect(rotated.verifyAccessToken(fresh)).resolves.toBeTruthy();
  });

  it('token tanpa kid diverifikasi dengan secret aktif (kompatibilitas)', async () => {
    const legacy = await new JwtService().signAsync(
      { sub: subject.id },
      { secret: NEW, issuer: 'hris-api', audience: 'hris', algorithm: 'HS256', expiresIn: 60 },
    );
    await expect(service(NEW, OLD).verifyAccessToken(legacy)).resolves.toMatchObject({
      sub: subject.id,
    });
    await expect(service(OLD).verifyAccessToken(legacy)).rejects.toBeTruthy();
  });
});
