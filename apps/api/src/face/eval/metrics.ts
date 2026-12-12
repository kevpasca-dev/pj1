import { cosineSimilarity } from '@hris/shared';
import { seededRandom } from '../testing/face-images.js';

export interface IdentitySamples {
  identity: string;
  embeddings: Float32Array[];
}

export interface PairScores {
  genuine: number[];
  impostor: number[];
}

/**
 * Skor pasangan: genuine = foto orang yang sama, impostor = foto orang berbeda.
 * Pasangan impostor diambil acak (deterministik) agar dataset besar tetap cepat.
 */
export function pairScores(
  samples: readonly IdentitySamples[],
  options: { maxImpostorPairs?: number; seed?: number } = {},
): PairScores {
  const genuine: number[] = [];
  for (const { embeddings } of samples) {
    for (let i = 0; i < embeddings.length; i++) {
      for (let j = i + 1; j < embeddings.length; j++) {
        genuine.push(cosineSimilarity(embeddings[i]!, embeddings[j]!));
      }
    }
  }

  const people = samples.filter((s) => s.embeddings.length > 0);
  const impostor: number[] = [];
  const maxPairs = options.maxImpostorPairs ?? 200_000;
  const totalPairs = (people.length * (people.length - 1)) / 2;
  if (totalPairs <= maxPairs) {
    // Semua pasangan identitas, foto pertama masing-masing.
    for (let a = 0; a < people.length; a++) {
      for (let b = a + 1; b < people.length; b++) {
        impostor.push(cosineSimilarity(people[a]!.embeddings[0]!, people[b]!.embeddings[0]!));
      }
    }
  } else {
    const random = seededRandom(options.seed ?? 42);
    const pick = (n: number) => Math.floor(random() * n);
    while (impostor.length < maxPairs) {
      const a = pick(people.length);
      const b = pick(people.length);
      if (a === b) continue;
      const ea = people[a]!.embeddings;
      const eb = people[b]!.embeddings;
      impostor.push(cosineSimilarity(ea[pick(ea.length)]!, eb[pick(eb.length)]!));
    }
  }
  return { genuine, impostor };
}

export interface ThresholdRow {
  threshold: number;
  /** False Accept Rate: impostor ≥ ambang. */
  far: number;
  /** False Reject Rate: genuine < ambang. */
  frr: number;
}

export function thresholdTable(
  scores: PairScores,
  thresholds: readonly number[] = Array.from({ length: 51 }, (_, i) => 0.2 + i * 0.01),
): ThresholdRow[] {
  const rate = (values: number[], predicate: (v: number) => boolean) =>
    values.length ? values.filter(predicate).length / values.length : 0;
  return thresholds.map((t) => {
    const threshold = Math.round(t * 1000) / 1000;
    return {
      threshold,
      far: rate(scores.impostor, (v) => v >= threshold),
      frr: rate(scores.genuine, (v) => v < threshold),
    };
  });
}

/** Equal Error Rate: titik FAR ≈ FRR. */
export function equalErrorRate(rows: readonly ThresholdRow[]): ThresholdRow {
  return rows.reduce((best, row) =>
    Math.abs(row.far - row.frr) < Math.abs(best.far - best.frr) ? row : best,
  );
}

/** Ambang terendah dengan FAR ≤ target (FRR sekecil mungkin). Null bila tidak ada. */
export function thresholdForFar(rows: readonly ThresholdRow[], targetFar: number) {
  return (
    [...rows].sort((a, b) => a.threshold - b.threshold).find((r) => r.far <= targetFar) ?? null
  );
}
