import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FacePipeline } from '../core/pipeline.js';
import { makeTestImage } from '../testing/face-images.js';
import { missingModelFiles, OnnxFaceModels } from './onnx-models.js';

/** Uji model ONNX asli; dilewati bila model belum diunduh (`pnpm face:models`). */
const MODEL_DIR = resolve(process.env.FACE_MODEL_DIR ?? 'models/face');
const available = missingModelFiles(MODEL_DIR).length === 0;

describe.skipIf(!available)('model ONNX asli (YuNet + SFace)', () => {
  let models: OnnxFaceModels;

  beforeAll(async () => {
    models = await OnnxFaceModels.load(MODEL_DIR, { threads: 2 });
  });
  afterAll(() => models?.release());

  it('SFace menghasilkan embedding 128-d yang deterministik', async () => {
    const crop = new Uint8Array(112 * 112 * 3).map((_, i) => (i * 37) % 251);
    const a = await models.embed(crop);
    const b = await models.embed(crop);
    expect(a).toHaveLength(128);
    expect(Array.from(a).every(Number.isFinite)).toBe(true);
    expect(Array.from(b)).toEqual(Array.from(a));
  });

  it('YuNet tidak menemukan wajah pada pola uji', async () => {
    const pipeline = new FacePipeline(models);
    const result = await pipeline.analyze(await makeTestImage({ seed: 3 }));
    expect(result.quality.issues).toEqual(['NO_FACE']);
    expect(result.embedding).toBeNull();
  });
});
