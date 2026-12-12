/**
 * Uji akurasi internal pengenalan wajah (T-05.12).
 *
 *   pnpm --filter @hris/api face:eval -- --dataset ../../datasets/lfw [--out laporan.md]
 *
 * Struktur dataset: <folder>/<nama-orang>/<foto>.jpg (mis. LFW). Minimal 50 orang; orang
 * dengan ≥ 2 foto dipakai untuk pasangan genuine. Dataset berisi data biometrik: simpan di
 * luar repo (folder `datasets/` di-gitignore) dan pastikan izin pemakaiannya.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_SETTINGS, FACE_QUALITY_MESSAGE, type FaceQualityIssue } from '@hris/shared';
import { FacePipeline } from '../core/pipeline.js';
import { OnnxFaceModels } from '../engine/onnx-models.js';
import {
  equalErrorRate,
  type IdentitySamples,
  pairScores,
  thresholdForFar,
  thresholdTable,
} from './metrics.js';

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

async function main() {
  const { values } = parseArgs({
    options: {
      dataset: { type: 'string' },
      models: { type: 'string', default: process.env.FACE_MODEL_DIR ?? 'models/face' },
      out: { type: 'string' },
      'max-per-person': { type: 'string', default: '10' },
      'target-far': { type: 'string', default: '0.001' },
      // Tanpa cek kualitas: hanya butuh satu wajah terdeteksi (untuk dataset foto kecil).
      'skip-quality': { type: 'boolean', default: false },
    },
  });
  if (!values.dataset) throw new Error('Wajib: --dataset <folder>');
  const datasetDir = resolve(values.dataset);
  const maxPerPerson = Number(values['max-per-person']);
  const targetFar = Number(values['target-far']);

  const models = await OnnxFaceModels.load(resolve(values.models!), { threads: 4 });
  const pipeline = new FacePipeline(models);
  const people = (await readdir(datasetDir, { withFileTypes: true })).filter((d) =>
    d.isDirectory(),
  );
  if (people.length < 50) console.warn(`⚠ Hanya ${people.length} orang; T-05.12 meminta ≥ 50.`);

  const samples: IdentitySamples[] = [];
  const failures = new Map<FaceQualityIssue, number>();
  let images = 0;
  for (const [index, person] of people.entries()) {
    const files = (await readdir(join(datasetDir, person.name)))
      .filter((f) => IMAGE_EXT.has(extname(f).toLowerCase()))
      .sort()
      .slice(0, maxPerPerson);
    const embeddings: Float32Array[] = [];
    for (const file of files) {
      images++;
      const result = await pipeline.analyze(await readFile(join(datasetDir, person.name, file)), {
        ignoreQuality: values['skip-quality'],
      });
      const blocking = values['skip-quality']
        ? result.quality.issues.filter((i) => i === 'NO_FACE' || i === 'INVALID_IMAGE')
        : result.quality.issues;
      if (blocking.length === 0 && result.embedding) embeddings.push(result.embedding);
      for (const issue of blocking) failures.set(issue, (failures.get(issue) ?? 0) + 1);
    }
    samples.push({ identity: person.name, embeddings });
    if ((index + 1) % 25 === 0) console.error(`… ${index + 1}/${people.length} orang`);
  }

  const enrolled = samples.reduce((n, s) => n + s.embeddings.length, 0);
  const scores = pairScores(samples);
  const rows = thresholdTable(scores);
  const eer = equalErrorRate(rows);
  const recommended = thresholdForFar(rows, targetFar);
  const current = DEFAULT_SETTINGS.face.verifyThreshold;
  const atCurrent = rows.find((r) => Math.abs(r.threshold - current) < 1e-9);

  const lines = [
    `# Hasil uji akurasi wajah (T-05.12)`,
    '',
    `- Tanggal: ${new Date().toISOString()}`,
    `- Model: ${models.modelVersion}`,
    `- Dataset: ${people.length} orang, ${images} foto, ${enrolled} foto lolos (${pct(enrolled / Math.max(1, images))})`,
    `- Pasangan genuine: ${scores.genuine.length}, impostor: ${scores.impostor.length}`,
    `- EER: ${pct(eer.far)} pada ambang ${eer.threshold.toFixed(2)}`,
    recommended
      ? `- **Ambang untuk FAR ≤ ${pct(targetFar)}: ${recommended.threshold.toFixed(2)}** (FRR ${pct(recommended.frr)})`
      : `- Tidak ada ambang dengan FAR ≤ ${pct(targetFar)} dalam rentang uji`,
    atCurrent
      ? `- Ambang default saat ini ${current}: FAR ${pct(atCurrent.far)}, FRR ${pct(atCurrent.frr)}`
      : '',
    '',
    failures.size ? '## Foto gagal (failure to enroll)' : '',
    ...[...failures].map(([issue, n]) => `- ${FACE_QUALITY_MESSAGE[issue]}: ${n}`),
    '',
    '## FAR/FRR per ambang',
    '',
    '| Ambang | FAR | FRR |',
    '| --- | --- | --- |',
    ...rows
      .filter((r) => Math.round(r.threshold * 100) % 2 === 0)
      .map((r) => `| ${r.threshold.toFixed(2)} | ${pct(r.far)} | ${pct(r.frr)} |`),
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '');

  const report = lines.join('\n') + '\n';
  if (values.out) await writeFile(values.out, report, 'utf8');
  // eslint-disable-next-line no-console -- laporan CLI ke stdout
  console.log(report);
  await models.release();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
