import { cosineSimilarity, DEFAULT_SETTINGS } from '@hris/shared';
import { describe, expect, it } from 'vitest';
import { SyntheticFaceModels } from '../engine/synthetic-models.js';
import { makeTestImage } from '../testing/face-images.js';
import { laplacianVariance, rgbToGray } from './image-stats.js';
import { FacePipeline } from './pipeline.js';

const pipeline = new FacePipeline(new SyntheticFaceModels());

describe('FacePipeline (model sintetis)', () => {
  it('gambar rusak → INVALID_IMAGE', async () => {
    const result = await pipeline.analyze(Buffer.from('bukan gambar'));
    expect(result.quality.issues).toEqual(['INVALID_IMAGE']);
    expect(result.embedding).toBeNull();
  });

  it('gambar polos → NO_FACE', async () => {
    const result = await pipeline.analyze(await makeTestImage({ seed: 1, flat: true }));
    expect(result.quality.issues).toEqual(['NO_FACE']);
  });

  it('foto baik → embedding ternormalisasi 128-d & preview JPEG', async () => {
    const result = await pipeline.analyze(await makeTestImage({ seed: 1 }), {
      pose: 'FRONT',
      withPreview: true,
    });
    expect(result.quality.issues).toEqual([]);
    expect(result.embedding).toHaveLength(DEFAULT_SETTINGS.face.embeddingDimensions);
    const norm = Math.hypot(...Array.from(result.embedding!));
    expect(norm).toBeCloseTo(1, 5);
    expect(result.preview?.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('gelap & buram terdeteksi', async () => {
    const dark = await pipeline.analyze(
      await makeTestImage({ seed: 2, brightness: 25, contrast: 15 }),
    );
    expect(dark.quality.issues).toContain('TOO_DARK');
    const blurry = await pipeline.analyze(await makeTestImage({ seed: 2, noise: 0, blur: 8 }));
    expect(blurry.quality.issues).toContain('BLURRY');
  });

  it('kemiripan: "orang" sama tinggi, "orang" berbeda rendah (T-05.04)', async () => {
    const embed = async (seed: number, noiseSeed: number) =>
      (await pipeline.analyze(await makeTestImage({ seed, noiseSeed, noise: 10 }))).embedding!;
    const a1 = await embed(10, 1);
    const a2 = await embed(10, 2);
    const b1 = await embed(20, 1);
    const threshold = DEFAULT_SETTINGS.face.verifyThreshold;
    expect(cosineSimilarity(a1, a2)).toBeGreaterThan(0.95);
    expect(cosineSimilarity(a1, b1)).toBeLessThan(threshold);
  });
});

describe('statistik gambar', () => {
  it('varians Laplacian: pola tajam ≫ bidang rata', () => {
    const w = 20;
    const sharp = new Uint8Array(w * w * 3).map((_, i) => (Math.floor(i / 3) % 2 ? 255 : 0));
    const flat = new Uint8Array(w * w * 3).fill(128);
    expect(laplacianVariance(rgbToGray(sharp, w, w), w, w)).toBeGreaterThan(1000);
    expect(laplacianVariance(rgbToGray(flat, w, w), w, w)).toBe(0);
  });
});
