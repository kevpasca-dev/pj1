import type { FaceQualityReport } from '../core/quality.js';
import type { AnalyzeOptions } from '../core/pipeline.js';

export interface WorkerData {
  modelDir: string;
  threads: number;
}

export interface WorkerRequest {
  id: number;
  image: Uint8Array;
  options: AnalyzeOptions;
}

export type WorkerResponse =
  | { type: 'ready'; modelVersion: string }
  | { type: 'fatal'; message: string }
  | {
      type: 'result';
      id: number;
      quality: FaceQualityReport;
      embedding: Float32Array | null;
      preview: Uint8Array | null;
    }
  | { type: 'error'; id: number; message: string };
