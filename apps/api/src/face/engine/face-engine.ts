import type { AnalyzeOptions, FaceAnalysis, FacePipeline } from '../core/pipeline.js';

/** Token DI mesin wajah. */
export const FACE_ENGINE = Symbol('FACE_ENGINE');

export type FaceEngineStatus = 'loading' | 'ready' | 'unavailable';

export interface FaceEngine {
  readonly modelVersion: string;
  status(): FaceEngineStatus;
  /** Alasan bila tidak tersedia (mis. berkas model belum diunduh). */
  readonly unavailableReason?: string;
  analyze(image: Buffer, options?: AnalyzeOptions): Promise<FaceAnalysis>;
  close(): Promise<void>;
}

/** Inferensi di thread utama — untuk model sintetis (test) dan skrip evaluasi. */
export class InlineFaceEngine implements FaceEngine {
  constructor(private readonly pipeline: FacePipeline) {}

  get modelVersion() {
    return this.pipeline.modelVersion;
  }

  status(): FaceEngineStatus {
    return 'ready';
  }

  analyze(image: Buffer, options?: AnalyzeOptions) {
    return this.pipeline.analyze(image, options);
  }

  async close() {}
}

/** Dipakai bila model belum tersedia: API tetap jalan, endpoint wajah membalas 503. */
export class UnavailableFaceEngine implements FaceEngine {
  readonly modelVersion = 'none';

  constructor(readonly unavailableReason: string) {}

  status(): FaceEngineStatus {
    return 'unavailable';
  }

  analyze(): Promise<FaceAnalysis> {
    return Promise.reject(new Error(this.unavailableReason));
  }

  async close() {}
}
