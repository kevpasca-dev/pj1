import { describe, expect, it } from 'vitest';
import { equalErrorRate, pairScores, thresholdForFar, thresholdTable } from './metrics.js';

const v = (...values: number[]) => Float32Array.from(values);

describe('metrik akurasi wajah (T-05.12)', () => {
  const samples = [
    { identity: 'a', embeddings: [v(1, 0, 0), v(0.9, 0.1, 0)] },
    { identity: 'b', embeddings: [v(0, 1, 0), v(0.1, 0.9, 0)] },
    { identity: 'c', embeddings: [v(0, 0, 1)] },
  ];

  it('menghitung pasangan genuine (dalam identitas) & impostor (antaridentitas)', () => {
    const scores = pairScores(samples);
    expect(scores.genuine).toHaveLength(2);
    expect(scores.impostor).toHaveLength(3);
    for (const g of scores.genuine) expect(g).toBeGreaterThan(0.9);
    for (const i of scores.impostor) expect(i).toBeLessThan(0.01);
  });

  it('mengambil sampel impostor bila pasangan terlalu banyak', () => {
    expect(pairScores(samples, { maxImpostorPairs: 2 }).impostor).toHaveLength(2);
  });

  it('FAR turun & FRR naik saat ambang naik; EER & ambang untuk target FAR', () => {
    const scores = { genuine: [0.5, 0.6, 0.7, 0.8], impostor: [0.1, 0.2, 0.3, 0.55] };
    const rows = thresholdTable(scores, [0.25, 0.4, 0.56, 0.65]);
    expect(rows.map((r) => r.far)).toEqual([0.5, 0.25, 0, 0]);
    expect(rows.map((r) => r.frr)).toEqual([0, 0, 0.25, 0.5]);
    expect(equalErrorRate(rows).threshold).toBe(0.4);
    expect(thresholdForFar(rows, 0)?.threshold).toBe(0.56);
    expect(thresholdForFar(thresholdTable({ genuine: [1], impostor: [1] }, [0.5]), 0)).toBeNull();
  });
});
