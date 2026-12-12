import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';

const FORMAT_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + IV_BYTES + TAG_BYTES;

/**
 * Enkripsi embedding wajah saat disimpan (T-05.08): AES-256-GCM, kunci 32 byte dari
 * FACE_EMBEDDING_KEY. AAD mengikat ciphertext ke template & karyawannya, sehingga embedding
 * tidak bisa dipindahkan ke baris karyawan lain tanpa ketahuan (dekripsi gagal).
 */
@Injectable()
export class FaceCryptoService {
  private readonly key: Buffer;
  /** Sidik jari kunci (bukan rahasia) untuk mengenali kunci yang dipakai saat rotasi. */
  readonly keyId: string;
  /** keyId → kunci: kunci aktif + kunci lama (selama rotasi, T-10.04). */
  private readonly keys = new Map<string, Buffer>();

  constructor(config: ConfigService<Env, true>) {
    this.key = Buffer.from(config.get('FACE_EMBEDDING_KEY', { infer: true }), 'base64');
    this.keyId = FaceCryptoService.fingerprint(this.key);
    this.keys.set(this.keyId, this.key);
    const previous = config.get('FACE_EMBEDDING_KEY_PREVIOUS', { infer: true });
    if (previous) {
      const key = Buffer.from(previous, 'base64');
      this.keys.set(FaceCryptoService.fingerprint(key), key);
    }
  }

  static fingerprint(key: Buffer): string {
    return createHash('sha256').update(key).digest('hex').slice(0, 8);
  }

  /** Apakah template dengan keyId ini bisa didekripsi (kunci aktif atau lama). */
  canDecrypt(keyId: string): boolean {
    return this.keys.has(keyId);
  }

  static aad(templateId: string, employeeId: string): Buffer {
    return Buffer.from(`face-template:${templateId}:${employeeId}`, 'utf8');
  }

  encrypt(embedding: Float32Array, aad: Buffer): Buffer {
    const plain = Buffer.alloc(embedding.length * 4);
    embedding.forEach((value, i) => plain.writeFloatLE(value, i * 4));
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([Buffer.from([FORMAT_VERSION]), iv, cipher.getAuthTag(), ciphertext]);
  }

  decrypt(payload: Uint8Array, aad: Buffer, keyId: string = this.keyId): Float32Array {
    const key = this.keys.get(keyId);
    if (!key) throw new Error(`Kunci embedding ${keyId} tidak tersedia`);
    const data = Buffer.from(payload);
    if (data.length <= HEADER_BYTES || data[0] !== FORMAT_VERSION) {
      throw new Error('Format embedding terenkripsi tidak dikenal');
    }
    const iv = data.subarray(1, 1 + IV_BYTES);
    const tag = data.subarray(1 + IV_BYTES, HEADER_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data.subarray(HEADER_BYTES)), decipher.final()]);
    const result = new Float32Array(plain.length / 4);
    for (let i = 0; i < result.length; i++) result[i] = plain.readFloatLE(i * 4);
    return result;
  }
}
