import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPrismaClient } from '@hris/database';
import type { Env } from '../config/env.js';
import { PrismaService } from './prisma.service.js';

/** Menutup pool koneksi saat aplikasi berhenti (enableShutdownHooks). */
@Injectable()
class PrismaLifecycle implements OnApplicationShutdown {
  private readonly logger = new Logger('Prisma');

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async onApplicationShutdown(): Promise<void> {
    await this.prisma.$disconnect();
    this.logger.log('Koneksi database ditutup');
  }
}

/**
 * Modul global penyedia Prisma Client. Koneksi dibuka saat query pertama
 * (lazy), sehingga aplikasi tetap bisa start untuk health check walau DB belum siap.
 */
@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createPrismaClient({
          connectionString: config.get('DATABASE_URL', { infer: true }),
          poolMax: config.get('DATABASE_POOL_MAX', { infer: true }),
          log:
            config.get('NODE_ENV', { infer: true }) === 'development'
              ? ['warn', 'error']
              : ['error'],
        }),
    },
    PrismaLifecycle,
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
