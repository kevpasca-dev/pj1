/**
 * Worker thread inferensi wajah: memuat model ONNX sekali, lalu memproses foto satu per satu
 * agar decode gambar & inferensi tidak memblokir event loop API (T-05.02).
 */
import { parentPort, workerData } from 'node:worker_threads';
import { FacePipeline } from '../core/pipeline.js';
import { OnnxFaceModels } from './onnx-models.js';
import type { WorkerData, WorkerRequest, WorkerResponse } from './worker-protocol.js';

const port = parentPort;
if (!port) throw new Error('face.worker harus dijalankan sebagai worker thread');

const { modelDir, threads } = workerData as WorkerData;

try {
  const models = await OnnxFaceModels.load(modelDir, { threads });
  const pipeline = new FacePipeline(models);
  port.postMessage({ type: 'ready', modelVersion: models.modelVersion } satisfies WorkerResponse);

  const handle = async (request: WorkerRequest) => {
    try {
      const result = await pipeline.analyze(Buffer.from(request.image), request.options);
      const transfer: ArrayBuffer[] = [];
      if (result.embedding) transfer.push(result.embedding.buffer as ArrayBuffer);
      port.postMessage(
        {
          type: 'result',
          id: request.id,
          quality: result.quality,
          embedding: result.embedding,
          preview: result.preview ? new Uint8Array(result.preview) : null,
        } satisfies WorkerResponse,
        transfer,
      );
    } catch (error) {
      port.postMessage({
        type: 'error',
        id: request.id,
        message: error instanceof Error ? error.message : String(error),
      } satisfies WorkerResponse);
    }
  };
  port.on('message', (request: WorkerRequest) => void handle(request));
} catch (error) {
  port.postMessage({
    type: 'fatal',
    message: error instanceof Error ? error.message : String(error),
  } satisfies WorkerResponse);
}
