import { describe, expect, it } from 'vitest';
import { AUDIT_JSON_MAX, auditJson, isSensitiveKey, redact } from './redact.js';

describe('redaksi audit log', () => {
  it('menyamarkan kredensial & biometrik, bersarang', () => {
    expect(
      redact({
        email: 'a@b.c',
        password: 'rahasia',
        newPassword: 'x',
        refreshToken: 't',
        pin: '1234',
        keys: { p256dh: 'k', auth: 'a' },
        nested: [{ currentPassword: 'p', name: 'Budi' }],
        embedding: [0.1, 0.2],
      }),
    ).toEqual({
      email: 'a@b.c',
      password: '[DISAMARKAN]',
      newPassword: '[DISAMARKAN]',
      refreshToken: '[DISAMARKAN]',
      pin: '[DISAMARKAN]',
      keys: { p256dh: '[DISAMARKAN]', auth: '[DISAMARKAN]' },
      nested: [{ currentPassword: '[DISAMARKAN]', name: 'Budi' }],
      embedding: '[DISAMARKAN]',
    });
  });

  it('kunci biasa yang mirip tidak ikut disamarkan', () => {
    expect(isSensitiveKey('author')).toBe(false);
    expect(isSensitiveKey('authority')).toBe(false);
    expect(isSensitiveKey('reason')).toBe(false);
    expect(isSensitiveKey('mapping')).toBe(false);
    expect(isSensitiveKey('photosDeleted')).toBe(false);
    expect(isSensitiveKey('attendancePinHash')).toBe(true);
    expect(isSensitiveKey('attendance_pin_hash')).toBe(true);
    expect(isSensitiveKey('refreshTokens')).toBe(true);
    expect(isSensitiveKey('Authorization')).toBe(true);
  });

  it('membuang biner, memotong string, membatasi ukuran', () => {
    expect(redact({ data: Buffer.from('abc') })).toEqual({ data: '[biner]' });
    expect((redact('x'.repeat(600)) as string).length).toBeLessThan(510);
    const big = auditJson({ rows: Array.from({ length: 40 }, () => 'y'.repeat(450)) }) as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(big).length).toBeLessThanOrEqual(AUDIT_JSON_MAX);
    expect(big._truncated).toBe(true);
    expect(auditJson(undefined)).toBeNull();
  });
});
