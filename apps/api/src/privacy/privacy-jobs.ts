import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { PrivacyService } from './privacy.service.js';

export const PRIVACY_QUEUE = 'privacy-retention';

/** Job retensi harian pukul 02.30 WIB (PRIVACY_JOBS=false untuk mematikan). */
@Injectable()
export class PrivacyJobScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PrivacyJobScheduler.name);

  constructor(
    @InjectQueue(PRIVACY_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.get('PRIVACY_JOBS', { infer: true })) return;
    try {
      await this.queue.upsertJobScheduler(
        'privacy-retention',
        { pattern: '30 2 * * *', tz: 'Asia/Jakarta' },
        { name: 'retention' },
      );
    } catch (error) {
      this.logger.error(`Gagal mendaftarkan job retensi privasi: ${(error as Error).message}`);
    }
  }
}

@Processor(PRIVACY_QUEUE)
export class PrivacyJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(PrivacyJobsProcessor.name);

  constructor(private readonly privacy: PrivacyService) {
    super();
  }

  async process() {
    const result = await this.privacy.runRetention();
    if (result.employeesPurged || result.auditLogsPurged) {
      this.logger.log(`Retensi privasi: ${JSON.stringify(result)}`);
    }
    return result;
  }
}
