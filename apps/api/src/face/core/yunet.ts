import type { Point } from './geometry.js';

/** Hasil deteksi wajah dalam koordinat gambar asli. */
export interface FaceDetection {
  /** [x, y, lebar, tinggi]. */
  box: readonly [number, number, number, number];
  score: number;
  /** 5 titik: mata (kiri & kanan gambar), hidung, sudut mulut (kiri & kanan gambar). */
  landmarks: readonly [Point, Point, Point, Point, Point];
}

/** Sisi input persegi model YuNet 2023mar (harus kelipatan 32). */
export const YUNET_INPUT_SIZE = 640;
export const YUNET_STRIDES = [8, 16, 32] as const;

export interface Letterbox {
  /** Faktor skala gambar asli → input model. */
  scale: number;
  /** Ukuran gambar setelah diskalakan (ditempel di pojok kiri atas, sisanya hitam). */
  width: number;
  height: number;
}

export function letterbox(
  width: number,
  height: number,
  size: number = YUNET_INPUT_SIZE,
): Letterbox {
  const scale = size / Math.max(width, height);
  return {
    scale,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Ubah RGB interleaved berukuran (w × h) menjadi tensor BGR CHW float32 berukuran
 * size × size (nilai 0–255 tanpa normalisasi, seperti `blobFromImage` di FaceDetectorYN).
 */
export function toYunetTensor(
  rgb: Uint8Array,
  width: number,
  height: number,
  size: number = YUNET_INPUT_SIZE,
): Float32Array {
  const plane = size * size;
  const tensor = new Float32Array(3 * plane);
  for (let y = 0; y < Math.min(height, size); y++) {
    for (let x = 0; x < Math.min(width, size); x++) {
      const p = (y * width + x) * 3;
      const i = y * size + x;
      tensor[i] = rgb[p + 2]!; // B
      tensor[plane + i] = rgb[p + 1]!; // G
      tensor[2 * plane + i] = rgb[p]!; // R
    }
  }
  return tensor;
}

type Outputs = Record<string, { data: ArrayLike<number> }>;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Decode keluaran YuNet (cls_*, obj_*, bbox_*, kps_* per stride) menjadi deteksi
 * dalam koordinat input model. Mengikuti post-processing `FaceDetectorYN` OpenCV.
 */
export function decodeYunet(
  outputs: Outputs,
  size: number = YUNET_INPUT_SIZE,
  scoreThreshold = 0.6,
): FaceDetection[] {
  const detections: FaceDetection[] = [];
  for (const stride of YUNET_STRIDES) {
    const cls = outputs[`cls_${stride}`]?.data;
    const obj = outputs[`obj_${stride}`]?.data;
    const bbox = outputs[`bbox_${stride}`]?.data;
    const kps = outputs[`kps_${stride}`]?.data;
    if (!cls || !obj || !bbox || !kps) throw new Error(`Keluaran YuNet stride ${stride} tidak ada`);
    const cols = Math.floor(size / stride);
    const rows = Math.floor(size / stride);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const score = Math.sqrt(clamp01(cls[idx]!) * clamp01(obj[idx]!));
        if (score < scoreThreshold) continue;
        const cx = (c + bbox[idx * 4]!) * stride;
        const cy = (r + bbox[idx * 4 + 1]!) * stride;
        const w = Math.exp(bbox[idx * 4 + 2]!) * stride;
        const h = Math.exp(bbox[idx * 4 + 3]!) * stride;
        const point = (n: number): Point => [
          (kps[idx * 10 + 2 * n]! + c) * stride,
          (kps[idx * 10 + 2 * n + 1]! + r) * stride,
        ];
        detections.push({
          box: [cx - w / 2, cy - h / 2, w, h],
          score,
          landmarks: [point(0), point(1), point(2), point(3), point(4)],
        });
      }
    }
  }
  return detections;
}

function iou(a: FaceDetection['box'], b: FaceDetection['box']): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/** Non-maximum suppression: buang kotak yang tumpang tindih dengan kotak berskor lebih tinggi. */
export function nonMaxSuppression(
  detections: readonly FaceDetection[],
  iouThreshold = 0.3,
  topK = 50,
): FaceDetection[] {
  const sorted = [...detections].sort((a, b) => b.score - a.score);
  const kept: FaceDetection[] = [];
  for (const det of sorted) {
    if (kept.every((k) => iou(k.box, det.box) < iouThreshold)) kept.push(det);
    if (kept.length >= topK) break;
  }
  return kept;
}

/** Kembalikan koordinat deteksi dari ruang input model ke gambar asli. */
export function rescaleDetection(det: FaceDetection, scale: number): FaceDetection {
  const s = (p: Point): Point => [p[0] / scale, p[1] / scale];
  return {
    score: det.score,
    box: [det.box[0] / scale, det.box[1] / scale, det.box[2] / scale, det.box[3] / scale],
    landmarks: [
      s(det.landmarks[0]),
      s(det.landmarks[1]),
      s(det.landmarks[2]),
      s(det.landmarks[3]),
      s(det.landmarks[4]),
    ],
  };
}
