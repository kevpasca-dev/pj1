import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type Provider,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPrismaClient } from '@hris/database';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Token koneksi DB khusus modul wajah (T-10.10). Peran DB aplikasi tidak punya hak SELECT
 * atas `face_templates.embedding_enc`; hanya koneksi ini (FACE_DATABASE_URL, peran `hris_face`)
 * yang boleh membaca embedding. Tanpa FACE_DATABASE_URL, koneksi utama dipakai.
 */
export const FACE_DB = Symbol('FACE_DB');
export type FaceDb = PrismaService;

export const faceDatabaseProvider: Provider = {
  provide: FACE_DB,
  inject: [ConfigService, PrismaService],
  useFactory: (config: ConfigService<Env, true>, prisma: PrismaService): FaceDb => {
    const url = config.get('FACE_DATABASE_URL', { infer: true });
    if (!url) return prisma;
    return createPrismaClient({
      connectionString: url,
      poolMax: Math.min(2, config.get('DATABASE_POOL_MAX', { infer: true }) ?? 2),
      log: ['error'],
    }) as FaceDb;
  },
};

/** Tutup koneksi wajah terpisah saat aplikasi berhenti. */
@Injectable()
export class FaceDatabaseLifecycle implements OnApplicationShutdown {
  private readonly logger = new Logger('FaceDatabase');

  constructor(
    @Inject(FACE_DB) private readonly faceDb: FaceDb,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.faceDb !== this.prisma) {
      await this.faceDb.$disconnect();
      this.logger.log('Koneksi database modul wajah ditutup');
    }
  }
}
