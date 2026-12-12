import { describe, expect, it } from 'vitest';
import {
  ALIGNED_FACE_LANDMARKS,
  ALIGNED_FACE_SIZE,
  type Affine,
  alignFace,
  applyAffine,
  estimateSimilarity,
  invertAffine,
  type Point,
  warpAffineRgb,
} from './geometry.js';

/** Similarity: skala s, rotasi θ, translasi (tx, ty). */
function similarity(s: number, theta: number, tx: number, ty: number): Affine {
  const a = s * Math.cos(theta);
  const b = s * Math.sin(theta);
  return [a, -b, tx, b, a, ty];
}

describe('estimateSimilarity', () => {
  it('memulihkan transformasi yang diketahui dari 5 titik', () => {
    const truth = similarity(2.5, 0.3, 40, -12);
    const dst = ALIGNED_FACE_LANDMARKS;
    const inverse = invertAffine(truth);
    const src = dst.map((p) => applyAffine(inverse, p));
    const estimated = estimateSimilarity(src, dst);
    for (const [i, value] of truth.entries()) expect(estimated[i]).toBeCloseTo(value, 6);
  });

  it('menolak titik yang tidak cukup atau berimpit', () => {
    expect(() => estimateSimilarity([[0, 0]], [[1, 1]])).toThrow(RangeError);
    const same: Point[] = [
      [5, 5],
      [5, 5],
    ];
    expect(() => estimateSimilarity(same, ALIGNED_FACE_LANDMARKS.slice(0, 2))).toThrow(RangeError);
  });

  it('invertAffine ∘ affine = identitas', () => {
    const m = similarity(1.7, -0.8, 3, 9);
    const back = applyAffine(invertAffine(m), applyAffine(m, [11, -4]));
    expect(back[0]).toBeCloseTo(11, 9);
    expect(back[1]).toBeCloseTo(-4, 9);
  });
});

describe('warpAffineRgb', () => {
  it('translasi bilangan bulat menggeser piksel apa adanya', () => {
    const w = 4;
    const h = 4;
    const src = new Uint8Array(w * h * 3).map((_, i) => i);
    const out = warpAffineRgb(src, w, h, [1, 0, -1, 0, 1, -1], 2, 2);
    // Piksel tujuan (0,0) = sumber (1,1)
    expect(Array.from(out.slice(0, 3))).toEqual(
      Array.from(src.slice((1 * w + 1) * 3, (1 * w + 1) * 3 + 3)),
    );
  });

  it('piksel di luar gambar sumber menjadi hitam', () => {
    const src = new Uint8Array(3 * 3 * 3).fill(200);
    const out = warpAffineRgb(src, 3, 3, [1, 0, 50, 0, 1, 50], 2, 2);
    expect(Array.from(out)).toEqual(new Array(12).fill(0));
  });
});

describe('alignFace', () => {
  it('menghasilkan crop 112×112 dengan titik wajah di posisi baku', () => {
    // Gambar 300×300: kotak putih kecil tepat di "hidung" pada posisi skala 2×.
    const w = 300;
    const rgb = new Uint8Array(w * w * 3);
    const scale = 2;
    const offset = 20;
    const nose = ALIGNED_FACE_LANDMARKS[2]!;
    const nx = Math.round(nose[0] * scale + offset);
    const ny = Math.round(nose[1] * scale + offset);
    for (let y = ny - 4; y <= ny + 4; y++) {
      for (let x = nx - 4; x <= nx + 4; x++) rgb.fill(255, (y * w + x) * 3, (y * w + x) * 3 + 3);
    }
    const landmarks = ALIGNED_FACE_LANDMARKS.map(
      ([x, y]) => [x * scale + offset, y * scale + offset] as const,
    );
    const crop = alignFace(rgb, w, w, landmarks);
    expect(crop.length).toBe(ALIGNED_FACE_SIZE * ALIGNED_FACE_SIZE * 3);
    const at = (x: number, y: number) =>
      crop[(Math.round(y) * ALIGNED_FACE_SIZE + Math.round(x)) * 3]!;
    expect(at(nose[0], nose[1])).toBeGreaterThan(200);
    expect(at(10, 10)).toBe(0);
  });
});
