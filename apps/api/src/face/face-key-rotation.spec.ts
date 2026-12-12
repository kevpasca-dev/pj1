import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { FaceCryptoService } from './face-crypto.service.js';
import { rotateFaceKeys } from './face-key-rotation.js';

const OLD = Buffer.alloc(32, 1).toString('base64');
const NEW = Buffer.alloc(32, 2).toString('base64');
const crypto = (current: string, previous?: string) =>
  new FaceCryptoService({
    get: (key: string) =>
      ({ FACE_EMBEDDING_KEY: current, FACE_EMBEDDING_KEY_PREVIOUS: previous })[key],
  } as unknown as ConfigService<Env, true>);

interface Row {
  id: string;
  employeeId: string;
  keyId: string;
  embeddingEnc: Uint8Array;
}

/** Tiruan minimal `prisma.faceTemplate` untuk fungsi rotasi. */
function fakeDb(rows: Row[]) {
  const matches = (row: Row, where: { keyId: { not: string }; id?: { notIn: string[] } }) =>
    row.keyId !== where.keyId.not && !(where.id?.notIn ?? []).includes(row.id);
  return {
    rows,
    faceTemplate: {
      findMany: async ({ where, take }: { where: Parameters<typeof matches>[1]; take: number }) =>
        rows.filter((r) => matches(r, where)).slice(0, take),
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        Object.assign(
          rows.find((r) => r.id === where.id)!,
          data,
        );
        return { id: where.id };
      },
      count: async ({ where }: { where: Parameters<typeof matches>[1] }) =>
        rows.filter((r) => matches(r, where)).length,
    },
  };
}

describe('rotasi kunci enkripsi embedding (T-10.04)', () => {
  it('mengenkripsi ulang template dengan kunci baru, yang rusak dilewati', async () => {
    const old = crypto(OLD);
    const embedding = Float32Array.from({ length: 8 }, (_, i) => i / 10);
    const row = (id: string): Row => ({
      id,
      employeeId: 'emp-1',
      keyId: old.keyId,
      embeddingEnc: new Uint8Array(old.encrypt(embedding, FaceCryptoService.aad(id, 'emp-1'))),
    });
    const broken: Row = { ...row('t3'), embeddingEnc: new Uint8Array(40) };
    const db = fakeDb([row('t1'), row('t2'), broken]);

    const rotating = crypto(NEW, OLD);
    const result = await rotateFaceKeys(db as never, rotating, {
      batchSize: 2,
      log: () => undefined,
    });
    expect(result).toEqual({ rotated: 2, failed: 1, remaining: 1 });

    const fresh = crypto(NEW);
    const t1 = db.rows[0]!;
    expect(t1.keyId).toBe(fresh.keyId);
    expect(
      Array.from(fresh.decrypt(Buffer.from(t1.embeddingEnc), FaceCryptoService.aad('t1', 'emp-1'))),
    ).toEqual(Array.from(embedding));
    // Kunci lama tidak lagi bisa membuka template yang sudah dirotasi.
    expect(old.canDecrypt(t1.keyId)).toBe(false);
  });
});
