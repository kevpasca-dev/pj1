import { type FacePose, FaceQualityIssue, l2Normalize } from '@hris/shared';
import sharp from 'sharp';
import { ALIGNED_FACE_SIZE, alignFace } from './geometry.js';
import { laplacianVariance, mean, rgbToGray } from './image-stats.js';
import { assessFaceQuality, type FaceQualityReport, primaryFace } from './quality.js';
import type { FaceDetection } from './yunet.js';

/** Sisi terpanjang gambar yang diproses; foto lebih besar diperkecil dulu. */
export const MAX_IMAGE_SIDE = 1280;

/**
 * Model deteksi & embedding. Implementasi nyata memakai ONNX Runtime (onnx-models.ts);
 * test memakai model sintetis (synthetic-models.ts).
 */
export interface FaceModels {
  readonly modelVersion: string;
  detect(rgb: Uint8Array, width: number, height: number): Promise<FaceDetection[]>;
  /** Embedding mentah (belum dinormalisasi) dari crop RGB 112×112. */
  embed(alignedRgb: Uint8Array): Promise<Float32Array>;
}

export interface FaceAnalysis {
  quality: FaceQualityReport;
  /** Embedding ternormalisasi L2; hanya ada bila tidak ada masalah kualitas. */
  embedding: Float32Array | null;
  /** JPEG crop wajah (untuk ditinjau HR), bila diminta. */
  preview: Buffer | null;
}

export interface AnalyzeOptions {
  pose?: FacePose;
  withPreview?: boolean;
  /** Hitung embedding selama ada wajah, walau ada masalah kualitas (khusus evaluasi). */
  ignoreQuality?: boolean;
}

interface DecodedImage {
  rgb: Uint8Array;
  width: number;
  height: number;
}

async function decode(image: Buffer): Promise<DecodedImage | null> {
  try {
    const { data, info } = await sharp(image, { failOn: 'error', limitInputPixels: 40_000_000 })
      .rotate() // ikuti orientasi EXIF dari kamera ponsel
      .resize({
        width: MAX_IMAGE_SIDE,
        height: MAX_IMAGE_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) return null;
    return { rgb: new Uint8Array(data.buffer, data.byteOffset, data.length), ...info };
  } catch {
    return null;
  }
}

async function facePreview(img: DecodedImage, face: FaceDetection): Promise<Buffer> {
  const [x, y, w, h] = face.box;
  const pad = Math.max(w, h) * 0.35;
  const left = Math.max(0, Math.floor(x - pad));
  const top = Math.max(0, Math.floor(y - pad));
  const right = Math.min(img.width, Math.ceil(x + w + pad));
  const bottom = Math.min(img.height, Math.ceil(y + h + pad));
  return sharp(Buffer.from(img.rgb.buffer, img.rgb.byteOffset, img.rgb.length), {
    raw: { width: img.width, height: img.height, channels: 3 },
  })
    .extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) })
    .resize({ width: 256, height: 256, fit: 'inside' })
    .jpeg({ quality: 80 })
    .toBuffer();
}

/** Deteksi → align → cek kualitas → embedding (T-05.03, T-05.04). */
export class FacePipeline {
  constructor(private readonly models: FaceModels) {}

  get modelVersion() {
    return this.models.modelVersion;
  }

  async analyze(image: Buffer, options: AnalyzeOptions = {}): Promise<FaceAnalysis> {
    const img = await decode(image);
    if (!img) {
      return {
        quality: { issues: [FaceQualityIssue.INVALID_IMAGE], score: 0, metrics: null },
        embedding: null,
        preview: null,
      };
    }

    const detections = await this.models.detect(img.rgb, img.width, img.height);
    const face = primaryFace(detections);
    let aligned: Uint8Array | null = null;
    let crop: { brightness: number; sharpness: number } | null = null;
    if (face) {
      aligned = alignFace(img.rgb, img.width, img.height, face.landmarks);
      const gray = rgbToGray(aligned, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE);
      crop = {
        brightness: mean(gray),
        sharpness: laplacianVariance(gray, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE),
      };
    }

    const quality = assessFaceQuality({
      detections,
      imageWidth: img.width,
      imageHeight: img.height,
      crop,
      requestedPose: options.pose,
    });

    const ok = aligned !== null && (options.ignoreQuality || quality.issues.length === 0);
    const embedding = ok ? l2Normalize(await this.models.embed(aligned!)) : null;
    const preview = ok && options.withPreview && face ? await facePreview(img, face) : null;
    return { quality, embedding, preview };
  }
}
