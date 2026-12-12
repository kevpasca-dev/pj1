import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis/redis.module.js';
import { FACE_ENGINE, type FaceEngine } from '../face/engine/face-engine.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface CheckResult {
  status: 'up' | 'down' | 'disabled' | 'loading';
  latencyMs?: number;
  detail?: string;
}

export interface Readiness {
  status: 'ok' | 'error';
  checks: { database: CheckResult; redis: CheckResult; faceEngine: CheckResult };
}

const TIMEOUT_MS = 2_000;

async function timed(probe: () => Promise<unknown>): Promise<CheckResult> {
  const start = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
      }),
    ]);
    return { status: 'up', latencyMs: Math.round(performance.now() - start) };
  } catch (error) {
    return { status: 'down', detail: (error as Error).message.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

/** Pemeriksaan kesiapan (T-12.05): DB, Redis, dan model wajah termuat. */
@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(FACE_ENGINE) private readonly engine: FaceEngine,
  ) {}

  faceEngine(): CheckResult {
    const status = this.engine.status();
    if (status === 'ready') return { status: 'up', detail: this.engine.modelVersion };
    if (status === 'loading') return { status: 'loading' };
    // FACE_ENGINE=off atau model belum diunduh: aplikasi tetap melayani absen cadangan.
    return { status: 'disabled', detail: this.engine.unavailableReason };
  }

  async readiness(): Promise<Readiness> {
    const [database, redis] = await Promise.all([
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      timed(() => this.redis.ping()),
    ]);
    const faceEngine = this.faceEngine();
    // Model yang masih dimuat menahan trafik (absen wajah akan gagal); "disabled" tidak.
    const ok = database.status === 'up' && redis.status === 'up' && faceEngine.status !== 'loading';
    return { status: ok ? 'ok' : 'error', checks: { database, redis, faceEngine } };
  }
}
