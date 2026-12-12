import { ALIGNED_FACE_SIZE, ALIGNED_FACE_LANDMARKS, type Point } from '../core/geometry.js';
import { rgbToGray, standardDeviation } from '../core/image-stats.js';
import type { FaceModels } from '../core/pipeline.js';
import type { FaceDetection } from '../core/yunet.js';

/**
 * Model PALSU untuk test & demo tanpa berkas ONNX (FACE_ENGINE=synthetic). DILARANG di produksi.
 *
 * - Deteksi: gambar yang seragam total (simpangan baku < 2) dianggap tanpa wajah; selain itu
 *   satu wajah frontal di tengah gambar.
 * - Arah toleh: blok penanda di pojok kiri atas (`makeTestImage({ turn })`) menggeser titik
 *   hidung sehingga yaw ≈ ±25°.
 * - Embedding: rata-rata blok 8×16 dari crop grayscale, dikurangi rata-ratanya. Gambar yang
 *   sama → embedding identik; gambar dengan pola dasar sama + derau kecil → sangat mirip;
 *   pola dasar berbeda → hampir ortogonal. Cukup untuk menguji alur enrollment & duplikasi.
 */
function markerTurn(rgb: Uint8Array): 'LEFT' | 'RIGHT' | null {
  const [r, g, b] = [rgb[0]!, rgb[1]!, rgb[2]!];
  if (g > 20) return null;
  if (r > 230 && b < 20) return 'LEFT';
  if (b > 230 && r < 20) return 'RIGHT';
  return null;
}

export class SyntheticFaceModels implements FaceModels {
  readonly modelVersion = 'synthetic-test';

  async detect(rgb: Uint8Array, width: number, height: number): Promise<FaceDetection[]> {
    if (standardDeviation(rgbToGray(rgb, width, height)) < 2) return [];
    const size = Math.min(width, height) * 0.5;
    const x = (width - size) / 2;
    const y = (height - size) / 2;
    const scale = size / ALIGNED_FACE_SIZE;
    const map = ([px, py]: Point): Point => [x + px * scale, y + py * scale];
    const lm = ALIGNED_FACE_LANDMARKS;
    // yaw = asin(2·offset/jarakMata) → offset = sin(25°)·jarakMata/2 (positif = ke kiri karyawan).
    const turn = markerTurn(rgb);
    const eyeDist = (lm[1]![0] - lm[0]![0]) * scale;
    const noseShift = turn
      ? Math.sin((25 * Math.PI) / 180) * (eyeDist / 2) * (turn === 'LEFT' ? 1 : -1)
      : 0;
    const nose = map(lm[2]!);
    return [
      {
        box: [x, y, size, size],
        score: 0.99,
        landmarks: [
          map(lm[0]!),
          map(lm[1]!),
          [nose[0] + noseShift, nose[1]],
          map(lm[3]!),
          map(lm[4]!),
        ],
      },
    ];
  }

  async embed(alignedRgb: Uint8Array): Promise<Float32Array> {
    const gray = rgbToGray(alignedRgb, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE);
    const cols = 8;
    const rows = 16;
    const out = new Float32Array(cols * rows);
    const bw = ALIGNED_FACE_SIZE / cols;
    const bh = ALIGNED_FACE_SIZE / rows;
    for (let y = 0; y < ALIGNED_FACE_SIZE; y++) {
      for (let x = 0; x < ALIGNED_FACE_SIZE; x++) {
        const i = Math.floor(y / bh) * cols + Math.floor(x / bw);
        out[i] = out[i]! + gray[y * ALIGNED_FACE_SIZE + x]!;
      }
    }
    let avg = 0;
    for (const v of out) avg += v;
    avg /= out.length;
    for (let i = 0; i < out.length; i++) out[i] = out[i]! - avg;
    return out;
  }
}
