import { describe, expect, it, vi } from 'vitest';
import { clientIp, userOrIpTracker } from './trackers.js';

const verify = vi.fn(async (token: string) => {
  if (token === 'sah-a') return { sub: 'user-a' };
  if (token === 'sah-b') return { sub: 'user-b' };
  throw Object.assign(new Error('invalid'), { name: 'JsonWebTokenError' });
});
const track = userOrIpTracker(verify);
const req = (extra: Record<string, unknown> = {}) => ({ ip: '203.0.113.7', headers: {}, ...extra });

describe('userOrIpTracker', () => {
  it('token sah → per pengguna, walau IP sama (NAT kantor)', async () => {
    const a = await track(req({ headers: { authorization: 'Bearer sah-a' } }));
    const b = await track(req({ headers: { authorization: 'Bearer sah-b' } }));
    expect(a).toBe('u:user-a');
    expect(b).toBe('u:user-b');
  });

  it('token palsu/kedaluwarsa → anonim per IP (tidak membuat kuota baru)', async () => {
    expect(await track(req({ headers: { authorization: 'Bearer palsu-1' } }))).toBe(
      'ip:203.0.113.7',
    );
    expect(await track(req({ headers: { authorization: 'Bearer palsu-2' } }))).toBe(
      'ip:203.0.113.7',
    );
    expect(await track(req({ headers: { authorization: 'Basic sah-a' } }))).toBe('ip:203.0.113.7');
  });

  it('endpoint auth publik → per IP + akun (hash, tanpa menyimpan kredensial mentah)', async () => {
    const login = (identifier: string) => track(req({ body: { identifier, password: 'x' } }));
    const a = await login('Ani@Contoh.id');
    expect(a).toMatch(/^ip:203\.0\.113\.7\|c:[\w-]{22}$/);
    expect(a).not.toContain('ani');
    expect(await login(' ani@contoh.id ')).toBe(a);
    expect(await login('budi@contoh.id')).not.toBe(a);
    const refresh = await track(req({ body: { refreshToken: 'r'.repeat(43) } }));
    expect(refresh).not.toBe(a);
    expect(await track(req({ body: { email: 'ANI@contoh.id' } }))).not.toBe(a);
  });

  it('tanpa token & kredensial → per IP; IP kosong tetap punya kunci', async () => {
    expect(await track(req({ body: { lain: 1 } }))).toBe('ip:203.0.113.7');
    expect(await track({ headers: {} })).toBe('ip:unknown');
    expect(clientIp({ ip: '::1' })).toBe('::1');
  });
});
