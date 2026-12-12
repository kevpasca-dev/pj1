import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import { FaceCryptoService } from './face-crypto.service.js';
import type { FaceDb } from './face-database.js';
import { FaceGalleryService } from './face-gallery.service.js';

const crypto = new FaceCryptoService({
  get: (key: string) =>
    key === 'FACE_EMBEDDING_KEY' ? Buffer.alloc(32, 9).toString('base64') : undefined,
} as unknown as ConfigService<Env, true>);

const vec = (...values: number[]) => Float32Array.from(values);

function template(
  id: string,
  employeeId: string,
  embedding: Float32Array,
  status = 'ACTIVE',
  keyId = crypto.keyId,
) {
  return {
    id,
    employeeId,
    enrollmentId: `enr-${id}`,
    keyId,
    embeddingEnc: crypto.encrypt(embedding, FaceCryptoService.aad(id, employeeId)),
    enrollment: { status },
  };
}

function setup(rows: ReturnType<typeof template>[], redis: Partial<Redis> = {}) {
  const findMany = vi.fn(async () => rows);
  const store = new Map<string, number>();
  const fakeRedis = {
    get: vi.fn(async (k: string) => (store.has(k) ? String(store.get(k)) : null)),
    incr: vi.fn(async (k: string) => store.set(k, (store.get(k) ?? 0) + 1).get(k)!),
    ...redis,
  } as unknown as Redis;
  const gallery = new FaceGalleryService(
    { faceTemplate: { findMany } } as unknown as FaceDb,
    crypto,
    fakeRedis,
  );
  return { gallery, findMany };
}

describe('FaceGalleryService (pencocokan 1:N)', () => {
  const rows = [
    template('t1', 'budi', vec(1, 0, 0)),
    template('t2', 'budi', vec(0.9, 0.1, 0)),
    template('t3', 'ani', vec(0, 1, 0)),
    template('t4', 'citra', vec(0.7, 0.7, 0), 'PENDING'),
    template('t5', 'dodi', vec(1, 0, 0), 'REJECTED'),
  ];

  it('mengembalikan satu hasil terbaik per karyawan, urut kemiripan', async () => {
    const { gallery } = setup(rows);
    const result = await gallery.findSimilar('c1', vec(1, 0, 0));
    expect(result.map((r) => r.employeeId)).toEqual(['budi', 'citra', 'ani']);
    expect(result[0]).toMatchObject({ enrollmentId: 'enr-t1' });
    expect(result[0]!.similarity).toBeCloseTo(1, 5);
    expect(result[2]!.similarity).toBeCloseTo(0, 5);
  });

  it('menghormati excludeEmployeeId, filter status, limit, dan dimensi berbeda', async () => {
    const { gallery } = setup([...rows, template('t6', 'eko', vec(1, 0))]);
    expect(
      (await gallery.findSimilar('c1', vec(1, 0, 0), { excludeEmployeeId: 'budi' }))[0]!.employeeId,
    ).toBe('citra');
    expect(
      (await gallery.findSimilar('c1', vec(1, 0, 0), { statuses: ['ACTIVE'] })).map(
        (r) => r.employeeId,
      ),
    ).toEqual(['budi', 'ani']);
    expect(await gallery.findSimilar('c1', vec(1, 0, 0), { limit: 1 })).toHaveLength(1);
    expect(
      (await gallery.findSimilar('c1', vec(1, 0, 0))).some((r) => r.employeeId === 'eko'),
    ).toBe(false);
  });

  it('melewati template dengan kunci tak dikenal atau data rusak', async () => {
    const broken = { ...template('t7', 'fani', vec(1, 0, 0)), embeddingEnc: Buffer.alloc(40) };
    const unknownKey = template('t8', 'gita', vec(1, 0, 0), 'ACTIVE', 'deadbeef');
    const { gallery } = setup([broken, unknownKey, rows[0]!]);
    const entries = await gallery.entries('c1');
    expect(entries.map((e) => e.templateId)).toEqual(['t1']);
  });

  it('cache dipakai sampai versi Redis berubah (invalidate)', async () => {
    const { gallery, findMany } = setup(rows);
    await gallery.entries('c1');
    await gallery.entries('c1');
    expect(findMany).toHaveBeenCalledTimes(1);
    await gallery.invalidate('c1');
    await gallery.entries('c1');
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('tetap jalan saat Redis tidak tersedia', async () => {
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const { gallery } = setup(rows, { get: down, incr: down } as unknown as Partial<Redis>);
    await expect(gallery.invalidate('c1')).resolves.toBeUndefined();
    expect(await gallery.findSimilar('c1', vec(0, 1, 0), { limit: 1 })).toEqual([
      expect.objectContaining({ employeeId: 'ani' }),
    ]);
  });
});
