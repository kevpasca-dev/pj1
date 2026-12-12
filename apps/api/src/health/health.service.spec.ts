import { describe, expect, it, vi } from 'vitest';
import type { FaceEngine, FaceEngineStatus } from '../face/engine/face-engine.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { HealthService } from './health.service.js';

function make({ db = true, redis = true, face = 'ready' as FaceEngineStatus } = {}) {
  const prisma = {
    $queryRaw: vi.fn(() =>
      db ? Promise.resolve([{ '?column?': 1 }]) : Promise.reject(new Error('ECONNREFUSED')),
    ),
  } as unknown as PrismaService;
  const client = {
    ping: vi.fn(() => (redis ? Promise.resolve('PONG') : Promise.reject(new Error('redis mati')))),
  };
  const engine = {
    modelVersion: 'uji-1',
    status: () => face,
    unavailableReason: face === 'unavailable' ? 'FACE_ENGINE=off' : undefined,
  } as unknown as FaceEngine;
  return new HealthService(prisma, client as never, engine);
}

describe('HealthService.readiness', () => {
  it('semua sehat → ok', async () => {
    const result = await make().readiness();
    expect(result.status).toBe('ok');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.faceEngine).toEqual({ status: 'up', detail: 'uji-1' });
  });

  it('DB atau Redis mati → error dengan detail', async () => {
    const noDb = await make({ db: false }).readiness();
    expect(noDb.status).toBe('error');
    expect(noDb.checks.database).toEqual({ status: 'down', detail: 'ECONNREFUSED' });
    expect((await make({ redis: false }).readiness()).status).toBe('error');
  });

  it('model masih dimuat menahan trafik; wajah dimatikan tidak', async () => {
    expect((await make({ face: 'loading' }).readiness()).status).toBe('error');
    const off = await make({ face: 'unavailable' }).readiness();
    expect(off.status).toBe('ok');
    expect(off.checks.faceEngine).toEqual({ status: 'disabled', detail: 'FACE_ENGINE=off' });
  });
});
