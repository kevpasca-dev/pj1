import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LoginResponse } from '@hris/shared';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis/redis.module.js';
import type { Env } from '../config/env.js';

/**
 * Menyimpan hasil rotasi refresh token sebentar (masa toleransi) agar request paralel
 * yang membawa token lama yang sama (beberapa tab, prefetch) mendapat pasangan token baru
 * yang SAMA, bukan error. Isi dienkripsi AES-256-GCM dengan kunci turunan token lama,
 * sehingga hanya pemegang token lama yang dapat membukanya.
 */
@Injectable()
export class RotationCache {
  private readonly logger = new Logger(RotationCache.name);
  private readonly secret: string;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('TOKEN_HASH_SECRET', { infer: true });
  }

  private key(oldTokenHash: string) {
    return `auth:rotated:${oldTokenHash}`;
  }

  private encryptionKey(oldToken: string): Buffer {
    return createHmac('sha256', this.secret).update(`rotation:${oldToken}`).digest();
  }

  async store(
    oldToken: string,
    oldTokenHash: string,
    result: LoginResponse,
    ttlMs: number,
  ): Promise<void> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(oldToken), iv);
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(result), 'utf8'),
      cipher.final(),
    ]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
    try {
      await this.redis.set(this.key(oldTokenHash), payload, 'PX', ttlMs);
    } catch (error) {
      // Redis mati tidak boleh menggagalkan refresh; hanya kehilangan toleransi request paralel.
      this.logger.warn(`Gagal menyimpan cache rotasi: ${(error as Error).message}`);
    }
  }

  /** Tunggu sebentar bila rotasi oleh request lain belum selesai ditulis. */
  async load(oldToken: string, oldTokenHash: string, waitMs = 0): Promise<LoginResponse | null> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      let payload: string | null;
      try {
        payload = await this.redis.get(this.key(oldTokenHash));
      } catch {
        return null;
      }
      if (payload) return this.decrypt(oldToken, payload);
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  private decrypt(oldToken: string, payload: string): LoginResponse | null {
    try {
      const raw = Buffer.from(payload, 'base64');
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey(oldToken),
        raw.subarray(0, 12),
      );
      decipher.setAuthTag(raw.subarray(12, 28));
      const json = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString(
        'utf8',
      );
      return JSON.parse(json) as LoginResponse;
    } catch {
      return null;
    }
  }
}
