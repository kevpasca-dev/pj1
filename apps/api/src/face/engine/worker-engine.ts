import { Logger } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import type { AnalyzeOptions, FaceAnalysis } from '../core/pipeline.js';
import type { FaceEngine, FaceEngineStatus } from './face-engine.js';
import { ONNX_MODEL_VERSION } from './onnx-models.js';
import type { WorkerData, WorkerRequest, WorkerResponse } from './worker-protocol.js';

interface Pending {
  resolve: (value: FaceAnalysis) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  busy: number;
}

/** Batas waktu satu foto (termasuk antre di worker). */
const ANALYZE_TIMEOUT_MS = 30_000;

/**
 * Pool worker thread inferensi ONNX. Tiap worker memuat model sekali saat start; permintaan
 * dibagikan ke worker yang antreannya paling pendek. Worker yang mati diganti otomatis.
 */
export class WorkerFaceEngine implements FaceEngine {
  readonly modelVersion = ONNX_MODEL_VERSION;
  unavailableReason?: string;
  private readonly logger = new Logger('FaceEngine');
  private readonly slots: Slot[] = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private closed = false;

  constructor(
    private readonly workerUrl: URL,
    private readonly data: WorkerData,
    private readonly size: number,
  ) {
    for (let i = 0; i < size; i++) this.slots.push(this.spawn());
  }

  status(): FaceEngineStatus {
    if (this.unavailableReason) return 'unavailable';
    return this.slots.some((s) => s.ready) ? 'ready' : 'loading';
  }

  private spawn(): Slot {
    const worker = new Worker(this.workerUrl, { workerData: this.data });
    const slot: Slot = { worker, ready: false, busy: 0 };
    worker.on('message', (message: WorkerResponse) => this.onMessage(slot, message));
    worker.on('error', (error) => this.logger.error(`Worker wajah error: ${error.message}`));
    worker.on('exit', (code) => {
      if (this.closed || this.unavailableReason) return;
      this.logger.warn(`Worker wajah berhenti (kode ${code}); dijalankan ulang`);
      const index = this.slots.indexOf(slot);
      if (index >= 0) this.slots[index] = this.spawn();
    });
    return slot;
  }

  private onMessage(slot: Slot, message: WorkerResponse) {
    switch (message.type) {
      case 'ready':
        slot.ready = true;
        this.logger.log(`Model wajah dimuat (${message.modelVersion})`);
        return;
      case 'fatal':
        // Model gagal dimuat: semua worker akan gagal dengan cara yang sama.
        this.unavailableReason = message.message;
        this.logger.error(`Model wajah gagal dimuat: ${message.message}`);
        void this.close();
        return;
      case 'result':
      case 'error': {
        slot.busy = Math.max(0, slot.busy - 1);
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.type === 'error') pending.reject(new Error(message.message));
        else
          pending.resolve({
            quality: message.quality,
            embedding: message.embedding,
            preview: message.preview ? Buffer.from(message.preview) : null,
          });
      }
    }
  }

  analyze(image: Buffer, options: AnalyzeOptions = {}): Promise<FaceAnalysis> {
    const ready = this.slots.filter((s) => s.ready);
    if (this.unavailableReason || ready.length === 0) {
      return Promise.reject(new Error(this.unavailableReason ?? 'Model wajah sedang dimuat'));
    }
    const slot = ready.reduce((a, b) => (b.busy < a.busy ? b : a));
    const id = this.nextId++;
    return new Promise<FaceAnalysis>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Waktu pemrosesan wajah habis'));
      }, ANALYZE_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      slot.busy++;
      // Salin ke ArrayBuffer sendiri agar bisa ditransfer tanpa menyalin ulang.
      const copy = new Uint8Array(image);
      slot.worker.postMessage({ id, image: copy, options } satisfies WorkerRequest, [copy.buffer]);
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Mesin wajah dihentikan'));
      this.pending.delete(id);
    }
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
  }
}
