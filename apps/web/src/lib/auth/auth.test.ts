// @vitest-environment node
import { DEFAULT_ROLE_PERMISSIONS, Role } from '@hris/shared';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { describeDevice } from '../device';
import { clientIpFrom } from './api-client';
import { verifyAccessToken } from './jwt';
import { homePathFor, isPublicPath, navigationFor, safeNextPath } from './routes';

describe('safeNextPath', () => {
  it('hanya menerima path internal', () => {
    expect(safeNextPath('/karyawan?page=2')).toBe('/karyawan?page=2');
    expect(safeNextPath('//evil.com')).toBeNull();
    expect(safeNextPath('/\\evil.com')).toBeNull();
    expect(safeNextPath('https://evil.com')).toBeNull();
    expect(safeNextPath('/login')).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});

describe('routes', () => {
  it('halaman publik & halaman awal per peran', () => {
    expect(isPublicPath('/login')).toBe(true);
    expect(isPublicPath('/reset-password')).toBe(true);
    expect(isPublicPath('/dashboard')).toBe(false);
    expect(homePathFor(Role.KIOSK)).toBe('/kiosk');
    expect(homePathFor(Role.EMPLOYEE)).toBe('/dashboard');
  });

  it('sidebar disaring sesuai izin peran', () => {
    const labels = (role: Role) =>
      navigationFor(DEFAULT_ROLE_PERMISSIONS[role]).flatMap((s) => s.items.map((i) => i.label));

    const employee = labels(Role.EMPLOYEE);
    expect(employee).toContain('Absensi Saya');
    expect(employee).not.toContain('Pengguna');
    expect(employee).not.toContain('Absensi Tim');

    expect(labels(Role.MANAGER)).toContain('Absensi Tim');
    expect(labels(Role.HR_ADMIN)).toContain('Pengguna');
    expect(labels(Role.HR_ADMIN)).not.toContain('Peran & Izin');
    expect(labels(Role.SUPER_ADMIN)).toContain('Peran & Izin');
    expect(labels(Role.KIOSK)).toEqual(['Dasbor', 'Mode Kiosk']);
    expect(employee).toContain('Notifikasi');
    expect(employee).not.toContain('Delegasi');
    expect(labels(Role.MANAGER)).toContain('Delegasi');
    expect(labels(Role.HR_ADMIN)).toContain('Alur Persetujuan');
  });
});

describe('verifyAccessToken', () => {
  const secret = 'r'.repeat(32);
  const sign = (exp: number, issuer = 'hris-api') =>
    new SignJWT({ role: 'EMPLOYEE', perms: [] })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setIssuer(issuer)
      .setAudience('hris')
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(new TextEncoder().encode(secret));
  const now = Math.floor(Date.now() / 1000);

  it('menerima token valid, menolak secret/issuer salah & kedaluwarsa', async () => {
    expect((await verifyAccessToken(await sign(now + 600), secret))?.sub).toBe('u1');
    expect(await verifyAccessToken(await sign(now + 600), 's'.repeat(32))).toBeNull();
    expect(await verifyAccessToken(await sign(now + 600, 'lain'), secret)).toBeNull();
    expect(await verifyAccessToken(await sign(now - 10), secret)).toBeNull();
    expect(await verifyAccessToken(undefined, secret)).toBeNull();
  });

  it('leeway: token yang hampir habis dianggap kedaluwarsa', async () => {
    expect(await verifyAccessToken(await sign(now + 20), secret, 30)).toBeNull();
  });
});

describe('utilitas', () => {
  it('clientIpFrom memakai entri X-Forwarded-For paling kanan', () => {
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '1.2.3.4, 10.0.0.5' }))).toBe('10.0.0.5');
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': 'bukan ip' }))).toBeNull();
    expect(clientIpFrom(new Headers())).toBeNull();
  });

  it('describeDevice', () => {
    expect(
      describeDevice(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
      ),
    ).toBe('Chrome di Android');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0')).toBe(
      'Edge di Windows',
    );
  });
});
