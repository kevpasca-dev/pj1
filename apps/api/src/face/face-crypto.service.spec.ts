import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { FaceCryptoService } from './face-crypto.service.js';

function service(byte = 7) {
  const config = { get: () => Buffer.alloc(32, byte).toString('base64') };
  return new FaceCryptoService(config as unknown as ConfigService<Env, true>);
}

describe('FaceCryptoService (T-05.08)', () => {
  const embedding = Float32Array.from({ length: 128 }, (_, i) => Math.sin(i) / 10);
  const aad = FaceCryptoService.aad('template-1', 'employee-1');

  it('enkripsi → dekripsi mengembalikan embedding yang sama', () => {
    const crypto = service();
    const encrypted = crypto.encrypt(embedding, aad);
    expect(encrypted.length).toBe(1 + 12 + 16 + 128 * 4);
    expect(Array.from(crypto.decrypt(encrypted, aad))).toEqual(Array.from(embedding));
  });

  it('IV acak: ciphertext berbeda untuk embedding yang sama', () => {
    const crypto = service();
    expect(crypto.encrypt(embedding, aad).equals(crypto.encrypt(embedding, aad))).toBe(false);
  });

  it('gagal bila dipindah ke karyawan lain, diubah, atau kunci berbeda', () => {
    const crypto = service();
    const encrypted = crypto.encrypt(embedding, aad);
    expect(() =>
      crypto.decrypt(encrypted, FaceCryptoService.aad('template-1', 'employee-2')),
    ).toThrow();
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => crypto.decrypt(tampered, aad)).toThrow();
    expect(() => service(9).decrypt(encrypted, aad)).toThrow();
    expect(() => crypto.decrypt(Buffer.from([2, 1, 2]), aad)).toThrow(/Format/);
  });

  it('keyId adalah sidik jari kunci, berbeda per kunci', () => {
    expect(service().keyId).toMatch(/^[0-9a-f]{8}$/);
    expect(service().keyId).not.toBe(service(9).keyId);
  });
});
