/** Titik 2D [x, y]. */
export type Point = readonly [number, number];

/** Matriks affine 2×3 [a, b, c, d, e, f]: x' = a·x + b·y + c, y' = d·x + e·y + f. */
export type Affine = readonly [number, number, number, number, number, number];

/** Ukuran crop wajah ter-align untuk SFace/ArcFace. */
export const ALIGNED_FACE_SIZE = 112;

/**
 * Posisi 5 titik wajah baku pada crop 112×112 (template ArcFace/InsightFace, juga dipakai
 * `FaceRecognizerSF::alignCrop` OpenCV): mata, ujung hidung, sudut mulut.
 */
export const ALIGNED_FACE_LANDMARKS: readonly Point[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/**
 * Transformasi similarity (rotasi + skala seragam + translasi) least-squares yang
 * memetakan `src` ke `dst` (Umeyama 2D tanpa refleksi).
 */
export function estimateSimilarity(src: readonly Point[], dst: readonly Point[]): Affine {
  if (src.length !== dst.length || src.length < 2) {
    throw new RangeError('Butuh minimal 2 pasang titik dengan jumlah sama');
  }
  const n = src.length;
  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i]![0];
    sy += src[i]![1];
    dx += dst[i]![0];
    dy += dst[i]![1];
  }
  sx /= n;
  sy /= n;
  dx /= n;
  dy /= n;

  let num1 = 0; // Σ (x·u + y·v)
  let num2 = 0; // Σ (x·v − y·u)
  let den = 0; // Σ (x² + y²)
  for (let i = 0; i < n; i++) {
    const x = src[i]![0] - sx;
    const y = src[i]![1] - sy;
    const u = dst[i]![0] - dx;
    const v = dst[i]![1] - dy;
    num1 += x * u + y * v;
    num2 += x * v - y * u;
    den += x * x + y * y;
  }
  if (den === 0) throw new RangeError('Titik sumber berimpit');
  const a = num1 / den;
  const b = num2 / den;
  return [a, -b, dx - (a * sx - b * sy), b, a, dy - (b * sx + a * sy)];
}

export function applyAffine(m: Affine, [x, y]: Point): [number, number] {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
}

export function invertAffine(m: Affine): Affine {
  const [a, b, c, d, e, f] = m;
  const det = a * e - b * d;
  if (Math.abs(det) < 1e-12) throw new RangeError('Matriks tidak dapat diinvers');
  const ia = e / det;
  const ib = -b / det;
  const id = -d / det;
  const ie = a / det;
  return [ia, ib, -(ia * c + ib * f), id, ie, -(id * c + ie * f)];
}

/**
 * Warp gambar RGB (interleaved, 3 kanal) dengan matriks `m` (sumber → tujuan),
 * interpolasi bilinear; piksel di luar gambar sumber diisi hitam.
 */
export function warpAffineRgb(
  src: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  m: Affine,
  outWidth: number,
  outHeight: number,
): Uint8Array {
  const inv = invertAffine(m);
  const out = new Uint8Array(outWidth * outHeight * 3);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const fx = inv[0] * x + inv[1] * y + inv[2];
      const fy = inv[3] * x + inv[4] * y + inv[5];
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      if (x0 < 0 || y0 < 0 || x0 >= srcWidth - 1 || y0 >= srcHeight - 1) continue;
      const wx = fx - x0;
      const wy = fy - y0;
      const i00 = (y0 * srcWidth + x0) * 3;
      const i10 = i00 + 3;
      const i01 = i00 + srcWidth * 3;
      const i11 = i01 + 3;
      const o = (y * outWidth + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const top = src[i00 + ch]! * (1 - wx) + src[i10 + ch]! * wx;
        const bottom = src[i01 + ch]! * (1 - wx) + src[i11 + ch]! * wx;
        out[o + ch] = Math.round(top * (1 - wy) + bottom * wy);
      }
    }
  }
  return out;
}

/** Crop wajah ter-align 112×112 dari 5 titik wajah. */
export function alignFace(
  rgb: Uint8Array,
  width: number,
  height: number,
  landmarks: readonly Point[],
): Uint8Array {
  const m = estimateSimilarity(landmarks, ALIGNED_FACE_LANDMARKS);
  return warpAffineRgb(rgb, width, height, m, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE);
}
