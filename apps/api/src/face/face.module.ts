import { Inject, Logger, Module, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve } from 'node:path';
import type { Env } from '../config/env.js';
import { FacePipeline } from './core/pipeline.js';
import {
  FACE_ENGINE,
  type FaceEngine,
  InlineFaceEngine,
  UnavailableFaceEngine,
} from './engine/face-engine.js';
import { missingModelFiles } from './engine/onnx-models.js';
import { SyntheticFaceModels } from './engine/synthetic-models.js';
import { WorkerFaceEngine } from './engine/worker-engine.js';
import { EmployeeFaceController, FaceController } from './face.controller.js';
import { FaceCryptoService } from './face-crypto.service.js';
import { FaceDatabaseLifecycle, faceDatabaseProvider } from './face-database.js';
import { FaceGalleryService } from './face-gallery.service.js';
import { FaceService } from './face.service.js';

/** Pilih mesin wajah sesuai FACE_ENGINE; model dimuat sekali saat startup (T-05.02). */
const faceEngineProvider: Provider = {
  provide: FACE_ENGINE,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): FaceEngine => {
    const logger = new Logger('FaceEngine');
    const kind = config.get('FACE_ENGINE', { infer: true });
    if (kind === 'off')
      return new UnavailableFaceEngine('Fitur wajah dinonaktifkan (FACE_ENGINE=off)');
    if (kind === 'synthetic') {
      logger.warn('FACE_ENGINE=synthetic: model PALSU, hanya untuk test/demo');
      return new InlineFaceEngine(new FacePipeline(new SyntheticFaceModels()));
    }
    const modelDir = resolve(config.get('FACE_MODEL_DIR', { infer: true }));
    const missing = missingModelFiles(modelDir);
    if (missing.length) {
      const reason = `Model wajah belum diunduh ke ${modelDir} (${missing.join(', ')}). Jalankan: pnpm --filter @hris/api face:models`;
      logger.warn(reason);
      return new UnavailableFaceEngine(reason);
    }
    return new WorkerFaceEngine(
      new URL('./engine/face.worker.js', import.meta.url),
      { modelDir, threads: config.get('FACE_ONNX_THREADS', { infer: true }) },
      config.get('FACE_WORKERS', { infer: true }),
    );
  },
};

@Module({
  controllers: [FaceController, EmployeeFaceController],
  providers: [
    faceEngineProvider,
    faceDatabaseProvider,
    FaceDatabaseLifecycle,
    FaceCryptoService,
    FaceGalleryService,
    FaceService,
  ],
  exports: [FACE_ENGINE, FaceCryptoService, FaceGalleryService, FaceService],
})
export class FaceModule implements OnApplicationShutdown {
  constructor(@Inject(FACE_ENGINE) private readonly engine: FaceEngine) {}

  async onApplicationShutdown() {
    await this.engine.close();
  }
}
