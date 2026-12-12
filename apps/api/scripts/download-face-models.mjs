/**
 * Unduh model wajah OpenCV Zoo ke FACE_MODEL_DIR (default: models/face).
 *
 *   pnpm --filter @hris/api face:models
 *
 * Sumber & lisensi: lihat docs/face-models.md. Berkas tidak di-commit (di-gitignore).
 * Bila SHA-256 sudah dipatok di bawah, berkas yang tidak cocok ditolak.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const BASE = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models';

const MODELS = [
  {
    file: 'face_detection_yunet_2023mar.onnx',
    url: `${BASE}/face_detection_yunet/face_detection_yunet_2023mar.onnx`,
    license: 'MIT',
    minBytes: 100_000,
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  },
  {
    file: 'face_recognition_sface_2021dec.onnx',
    url: `${BASE}/face_recognition_sface/face_recognition_sface_2021dec.onnx`,
    license: 'Apache-2.0',
    minBytes: 30_000_000,
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
  },
];

const dir = resolve(process.env.FACE_MODEL_DIR ?? 'models/face');
await mkdir(dir, { recursive: true });

for (const model of MODELS) {
  const target = join(dir, model.file);
  if (existsSync(target)) {
    const hash = createHash('sha256')
      .update(await readFile(target))
      .digest('hex');
    if (model.sha256 && hash !== model.sha256) {
      throw new Error(`${model.file} sudah ada tetapi SHA-256 tidak cocok: hapus lalu unduh ulang`);
    }
    console.log(`✓ ${model.file} sudah ada (sha256 cocok)`);
    continue;
  }
  console.log(`↓ ${model.file} (${model.license}) dari ${model.url}`);
  const response = await fetch(model.url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Gagal mengunduh ${model.file}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length < model.minBytes) {
    throw new Error(
      `${model.file} terlalu kecil (${data.length} byte) — kemungkinan bukan berkas model`,
    );
  }
  const hash = createHash('sha256').update(data).digest('hex');
  if (model.sha256 && hash !== model.sha256) {
    throw new Error(`SHA-256 ${model.file} tidak cocok: ${hash}`);
  }
  await writeFile(`${target}.part`, data);
  await rename(`${target}.part`, target);
  console.log(`✓ ${model.file} ${(data.length / 1e6).toFixed(1)} MB (sha256 ${hash})`);
}
console.log(`Model tersimpan di ${dir}`);
