import { BullRegistrar } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import type { Env } from '../../config/env.js';

/**
 * Worker BullMQ didaftarkan manual (`manualRegistration`) agar proses `PROCESS_ROLE=api` tidak
 * ikut memproses antrean; `all`/`worker` mendaftarkannya saat aplikasi siap.
 */
@Injectable()
export class WorkerRegistrationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkerRegistrationService.name);

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap() {
    const role = this.config.get('PROCESS_ROLE', { infer: true });
    if (role === 'api') {
      this.logger.log('PROCESS_ROLE=api: antrean diproses oleh proses worker terpisah');
      return;
    }
    this.moduleRef.get(BullRegistrar, { strict: false }).register();
  }
}
