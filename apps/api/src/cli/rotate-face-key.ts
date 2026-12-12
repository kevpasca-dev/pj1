/**
 * Rotasi kunci enkripsi embedding wajah (T-10.04):
 *   1. Isi FACE_EMBEDDING_KEY_PREVIOUS dengan kunci lama, FACE_EMBEDDING_KEY dengan kunci baru.
 *   2. `pnpm --filter @hris/api face:rotate-key` (memakai FACE_DATABASE_URL bila ada).
 *   3. Setelah `remaining: 0`, hapus FACE_EMBEDDING_KEY_PREVIOUS lalu restart API.
 */
import { existsSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { createPrismaClient } from '@hris/database';
import { validateEnv } from '../config/env.js';
import type { FaceDb } from '../face/face-database.js';
import { FaceCryptoService } from '../face/face-crypto.service.js';
import { rotateFaceKeys } from '../face/face-key-rotation.js';

for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);
const env = validateEnv(process.env);
const db = createPrismaClient({
  connectionString: env.FACE_DATABASE_URL ?? env.DATABASE_URL,
  poolMax: 1,
}) as FaceDb;
const crypto = new FaceCryptoService(new ConfigService(env));
try {
  const result = await rotateFaceKeys(db, crypto, { log: (m) => console.warn(m) });
  console.log(JSON.stringify({ activeKeyId: crypto.keyId, ...result }));
  process.exitCode = result.failed ? 1 : 0;
} finally {
  await db.$disconnect();
}
