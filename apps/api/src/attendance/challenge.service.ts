import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type AttendanceChallenge, LivenessAction } from '@hris/shared';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis/redis.module.js';

export type ChallengePurpose = 'ATTENDANCE' | 'KIOSK';

interface StoredChallenge {
  userId: string;
  purpose: ChallengePurpose;
  actions: LivenessAction[];
}

const key = (nonce: string) => `attendance:challenge:${nonce}`;

/** Pilih `count` aksi acak berbeda; kiri & kanan tidak muncul bersamaan agar tidak melelahkan. */
export function pickActions(
  count: number,
  random: (max: number) => number = randomInt,
): LivenessAction[] {
  const pool: LivenessAction[] = Object.values(LivenessAction);
  const picked: LivenessAction[] = [];
  while (picked.length < Math.min(count, 3) && pool.length) {
    const action = pool.splice(random(pool.length), 1)[0]!;
    picked.push(action);
    if (action === 'TURN_LEFT' || action === 'TURN_RIGHT') {
      const other = action === 'TURN_LEFT' ? 'TURN_RIGHT' : 'TURN_LEFT';
      const index = pool.indexOf(other);
      if (index >= 0) pool.splice(index, 1);
    }
  }
  return picked;
}

/**
 * Nonce + tantangan liveness acak (T-06.01): disimpan di Redis dengan TTL, dikaitkan ke
 * pengguna & tujuan, dan hanya bisa dipakai sekali.
 */
@Injectable()
export class ChallengeService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async issue(
    userId: string,
    purpose: ChallengePurpose,
    options: { steps: number; ttlSec: number },
  ): Promise<AttendanceChallenge> {
    const nonce = randomBytes(24).toString('base64url');
    const actions = pickActions(options.steps);
    const stored: StoredChallenge = { userId, purpose, actions };
    await this.redis.set(key(nonce), JSON.stringify(stored), 'EX', options.ttlSec);
    return {
      nonce,
      actions,
      ttlSec: options.ttlSec,
      expiresAt: new Date(Date.now() + options.ttlSec * 1000).toISOString(),
    };
  }

  /** Ambil & hapus tantangan secara atomik. Null bila kedaluwarsa, sudah dipakai, atau milik orang lain. */
  async consume(
    nonce: string,
    userId: string,
    purpose: ChallengePurpose,
  ): Promise<LivenessAction[] | null> {
    // GET + DEL dalam MULTI (GETDEL baru ada di Redis 6.2).
    const result = await this.redis.multi().get(key(nonce)).del(key(nonce)).exec();
    const raw = result?.[0]?.[1];
    if (typeof raw !== 'string') return null;
    try {
      const stored = JSON.parse(raw) as StoredChallenge;
      return stored.userId === userId && stored.purpose === purpose ? stored.actions : null;
    } catch {
      return null;
    }
  }
}
