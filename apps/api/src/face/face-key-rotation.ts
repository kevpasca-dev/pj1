import type { FaceDb } from './face-database.js';
import { FaceCryptoService } from './face-crypto.service.js';

export interface FaceKeyRotationResult {
  rotated: number;
  failed: number;
  remaining: number;
}

/**
 * Enkripsi ulang embedding wajah yang masih memakai kunci lama ke FACE_EMBEDDING_KEY aktif
 * (T-10.04). Idempoten: hanya baris dengan `key_id` berbeda yang diproses. Template yang
 * kuncinya tidak tersedia (atau rusak) dihitung gagal dan dibiarkan.
 */
export async function rotateFaceKeys(
  db: FaceDb,
  crypto: FaceCryptoService,
  options: { batchSize?: number; log?: (message: string) => void } = {},
): Promise<FaceKeyRotationResult> {
  const batchSize = options.batchSize ?? 200;
  let rotated = 0;
  let failed = 0;
  const skipped = new Set<string>();
  for (;;) {
    const rows = await db.faceTemplate.findMany({
      where: { keyId: { not: crypto.keyId }, id: { notIn: [...skipped] } },
      take: batchSize,
      orderBy: { id: 'asc' },
      select: { id: true, employeeId: true, keyId: true, embeddingEnc: true },
    });
    if (!rows.length) break;
    for (const row of rows) {
      const aad = FaceCryptoService.aad(row.id, row.employeeId);
      try {
        if (!crypto.canDecrypt(row.keyId)) throw new Error(`kunci ${row.keyId} tidak tersedia`);
        const embedding = crypto.decrypt(row.embeddingEnc, aad, row.keyId);
        await db.faceTemplate.update({
          where: { id: row.id },
          data: {
            embeddingEnc: new Uint8Array(crypto.encrypt(embedding, aad)),
            keyId: crypto.keyId,
          },
          // Cukup kolom id: peran hris_face tidak perlu mengembalikan seluruh baris.
          select: { id: true },
        });
        rotated++;
      } catch (error) {
        failed++;
        skipped.add(row.id);
        options.log?.(`Template ${row.id} gagal dirotasi: ${(error as Error).message}`);
      }
    }
  }
  const remaining = await db.faceTemplate.count({ where: { keyId: { not: crypto.keyId } } });
  return { rotated, failed, remaining };
}
