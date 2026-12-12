import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis/redis.module.js';
import type { Env } from '../config/env.js';

/**
 * Pencabutan access token sebelum kedaluwarsa (mis. akun/karyawan dinonaktifkan).
 * Access token bersifat stateless; tanpa ini token lama tetap berlaku hingga ±15 menit.
 * Disimpan di Redis: `revoked-user:<id>` = detik pencabutan, TTL = masa berlaku access token.
 */
@Injectable()
export class AccessRevocationService {
  private readonly logger = new Logger(AccessRevocationService.name);
  private readonly ttlSeconds: number;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.ttlSeconds = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  async revokeUser(userId: string): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    await this.redis.set(this.key(userId), String(now), 'EX', this.ttlSeconds + 60);
  }

  /** Hapus pencabutan (akun diaktifkan kembali). */
  async clear(userId: string): Promise<void> {
    await this.redis.del(this.key(userId));
  }

  /** Token yang terbit pada/ sebelum detik pencabutan dianggap tidak berlaku. */
  async isRevoked(userId: string, issuedAt: number | undefined): Promise<boolean> {
    try {
      const value = await this.redis.get(this.key(userId));
      if (!value) return false;
      return issuedAt === undefined || issuedAt <= Number(value);
    } catch (error) {
      // Redis mati: jangan kunci semua pengguna; token tetap dibatasi masa berlakunya.
      this.logger.warn(`Cek pencabutan token gagal: ${(error as Error).message}`);
      return false;
    }
  }

  private key(userId: string) {
    return `revoked-user:${userId}`;
  }
}
