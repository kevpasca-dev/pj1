import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import { ALIGNED_FACE_SIZE } from '../core/geometry.js';
import type { FaceModels } from '../core/pipeline.js';
import {
  decodeYunet,
  type FaceDetection,
  letterbox,
  nonMaxSuppression,
  rescaleDetection,
  toYunetTensor,
  YUNET_INPUT_SIZE,
} from '../core/yunet.js';

/**
 * Berkas model (OpenCV Zoo, lihat docs/face-models.md). Unduh dengan
 * `pnpm --filter @hris/api face:models` ke FACE_MODEL_DIR.
 */
export const FACE_MODEL_FILES = {
  detector: 'face_detection_yunet_2023mar.onnx',
  recognizer: 'face_recognition_sface_2021dec.onnx',
} as const;

export const ONNX_MODEL_VERSION = 'yunet-2023mar+sface-2021dec';

export function missingModelFiles(dir: string): string[] {
  return Object.values(FACE_MODEL_FILES).filter((file) => !existsSync(join(dir, file)));
}

/** Deteksi YuNet + embedding SFace (128-d) dengan ONNX Runtime CPU. */
export class OnnxFaceModels implements FaceModels {
  readonly modelVersion = ONNX_MODEL_VERSION;

  /** Sisi input persegi YuNet; diambil dari metadata model bila berbentuk tetap. */
  private readonly detectorSize: number;

  private constructor(
    private readonly detector: ort.InferenceSession,
    private readonly recognizer: ort.InferenceSession,
  ) {
    const meta = detector.inputMetadata[0];
    const side = meta?.isTensor ? meta.shape[2] : undefined;
    this.detectorSize =
      typeof side === 'number' && side > 0 && side % 32 === 0 ? side : YUNET_INPUT_SIZE;
  }

  static async load(dir: string, options: { threads?: number } = {}): Promise<OnnxFaceModels> {
    const missing = missingModelFiles(dir);
    if (missing.length)
      throw new Error(`Model wajah tidak ditemukan di ${dir}: ${missing.join(', ')}`);
    const sessionOptions: ort.InferenceSession.SessionOptions = {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: options.threads ?? 1,
      // SFace 2021dec menyimpan bobot sebagai graph input → ORT mencetak puluhan peringatan.
      logSeverityLevel: 3,
    };
    const [detector, recognizer] = await Promise.all([
      ort.InferenceSession.create(join(dir, FACE_MODEL_FILES.detector), sessionOptions),
      ort.InferenceSession.create(join(dir, FACE_MODEL_FILES.recognizer), sessionOptions),
    ]);
    return new OnnxFaceModels(detector, recognizer);
  }

  async detect(rgb: Uint8Array, width: number, height: number): Promise<FaceDetection[]> {
    const size = this.detectorSize;
    const box = letterbox(width, height, size);
    const resized =
      box.width === width && box.height === height
        ? rgb
        : await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), {
            raw: { width, height, channels: 3 },
          })
            .resize(box.width, box.height, { fit: 'fill' })
            .raw()
            .toBuffer();
    const tensor = new ort.Tensor(
      'float32',
      toYunetTensor(new Uint8Array(resized), box.width, box.height, size),
      [1, 3, size, size],
    );
    const outputs = await this.detector.run({ [this.detector.inputNames[0]!]: tensor });
    const decoded = decodeYunet(outputs as unknown as Record<string, { data: Float32Array }>, size);
    return nonMaxSuppression(decoded).map((d) => rescaleDetection(d, box.scale));
  }

  async embed(alignedRgb: Uint8Array): Promise<Float32Array> {
    // SFace: input RGB CHW 0–255 tanpa normalisasi (blobFromImage swapRB=true di OpenCV).
    const plane = ALIGNED_FACE_SIZE * ALIGNED_FACE_SIZE;
    const data = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      data[i] = alignedRgb[i * 3]!;
      data[plane + i] = alignedRgb[i * 3 + 1]!;
      data[2 * plane + i] = alignedRgb[i * 3 + 2]!;
    }
    const input = new ort.Tensor('float32', data, [1, 3, ALIGNED_FACE_SIZE, ALIGNED_FACE_SIZE]);
    const outputs = await this.recognizer.run({ [this.recognizer.inputNames[0]!]: input });
    const output = outputs[this.recognizer.outputNames[0]!];
    if (!output) throw new Error('Keluaran SFace tidak ada');
    return Float32Array.from(output.data as Float32Array);
  }

  async release(): Promise<void> {
    await Promise.all([this.detector.release(), this.recognizer.release()]);
  }
}
