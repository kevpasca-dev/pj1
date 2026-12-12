import { beforeAll, describe, expect, it } from 'vitest';
import { FacePipeline, type FaceAnalysis } from '../face/core/pipeline.js';
import { SyntheticFaceModels } from '../face/engine/synthetic-models.js';
import { makeTestImage } from '../face/testing/face-images.js';
import { evaluateLiveness } from './liveness.js';

/** Frame dari model sintetis: depan / toleh (penanda) — bukan foto wajah. */
describe('evaluateLiveness (T-06.03)', () => {
  const pipeline = new FacePipeline(new SyntheticFaceModels());
  const analyze = async (opts: Parameters<typeof makeTestImage>[0], ignoreQuality = true) =>
    pipeline.analyze(await makeTestImage(opts), { ignoreQuality });
  let front: FaceAnalysis;
  let front2: FaceAnalysis;
  let left: FaceAnalysis;
  let right: FaceAnalysis;
  let other: FaceAnalysis;
  let flat: FaceAnalysis;

  beforeAll(async () => {
    front = await analyze({ seed: 11, noiseSeed: 1 }, false);
    front2 = await analyze({ seed: 11, noiseSeed: 2, brightness: 134 });
    left = await analyze({ seed: 11, noiseSeed: 3, turn: 'LEFT' });
    right = await analyze({ seed: 11, noiseSeed: 4, turn: 'RIGHT' });
    other = await analyze({ seed: 99, noiseSeed: 5 });
    flat = await analyze({ seed: 11, flat: true });
  });

  const run = (frames: [string, FaceAnalysis][], actions: string[], clientScore?: number) =>
    evaluateLiveness({
      frames: frames.map(([label, analysis]) => ({ label, analysis })) as never,
      actions: actions as never,
      clientScore,
      consistencyThreshold: 0.4,
    });

  it('lolos: toleh kiri benar + kedip, skor menggabungkan skor klien', () => {
    const r = run(
      [
        ['NEUTRAL', front],
        ['TURN_LEFT', left],
        ['BLINK', front2],
      ],
      ['TURN_LEFT', 'BLINK'],
      1,
    );
    expect(r).toMatchObject({ passed: true, failure: null, score: 1 });
    expect(r.embedding).toHaveLength(128);
    expect(r.consistency).toBeGreaterThan(0.9);
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['SMILE', front2],
        ],
        ['SMILE'],
      ).score,
    ).toBe(0.85);
  });

  it('arah toleh salah / tidak menoleh → LIVENESS_FAILED', () => {
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['TURN_LEFT', right],
        ],
        ['TURN_LEFT'],
      ).failure,
    ).toBe('LIVENESS_FAILED');
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['TURN_RIGHT', front2],
        ],
        ['TURN_RIGHT'],
      ).failure,
    ).toBe('LIVENESS_FAILED');
  });

  it('urutan frame tidak sesuai tantangan', () => {
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['BLINK', front2],
        ],
        ['SMILE'],
      ).failure,
    ).toBe('LIVENESS_FAILED');
  });

  it('wajah berganti antar-frame → SPOOF_SUSPECTED', () => {
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['BLINK', other],
        ],
        ['BLINK'],
      ).failure,
    ).toBe('SPOOF_SUSPECTED');
  });

  it('frame identik (gambar statis) → SPOOF_SUSPECTED', () => {
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['BLINK', front],
        ],
        ['BLINK'],
      ).failure,
    ).toBe('SPOOF_SUSPECTED');
  });

  it('frame depan tanpa wajah → FACE_QUALITY; frame aksi tanpa wajah → LIVENESS_FAILED', () => {
    expect(
      run(
        [
          ['NEUTRAL', flat],
          ['BLINK', front2],
        ],
        ['BLINK'],
      ).failure,
    ).toBe('FACE_QUALITY');
    expect(
      run(
        [
          ['NEUTRAL', front],
          ['BLINK', flat],
        ],
        ['BLINK'],
      ).failure,
    ).toBe('LIVENESS_FAILED');
  });

  it('skor anti-spoof pasif membatasi skor akhir', () => {
    const r = evaluateLiveness({
      frames: [
        { label: 'NEUTRAL', analysis: front },
        { label: 'SMILE', analysis: front2 },
      ],
      actions: ['SMILE'],
      clientScore: 1,
      passiveScores: [0.3],
      consistencyThreshold: 0.4,
    });
    expect(r.score).toBe(0.3);
  });
});
