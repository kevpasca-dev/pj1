import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LeaveBalanceService } from './leave-balance.service.js';

export const LEAVE_QUEUE = 'leave-maintenance';

/**
 * Job saldo cuti (T-07.02): tiap tanggal 1 pukul 00:15 menyegarkan saldo tahun berjalan semua
 * perusahaan: akrual bulanan bertambah, dan di bulan Januari saldo tahun baru dibuat beserta
 * carry-over dari sisa tahun lalu. Bisa dimatikan dengan LEAVE_JOBS=false.
 */
@Injectable()
export class LeaveJobScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(LeaveJobScheduler.name);

  constructor(
    @InjectQueue(LEAVE_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.get('LEAVE_JOBS', { infer: true })) return;
    try {
      await this.queue.upsertJobScheduler(
        'leave-balances-monthly',
        { pattern: '15 0 1 * *' },
        { name: 'sync-balances' },
      );
    } catch (error) {
      this.logger.error(`Gagal mendaftarkan job saldo cuti: ${(error as Error).message}`);
    }
  }
}

@Injectable()
export class LeaveMaintenanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: LeaveBalanceService,
  ) {}

  /** Segarkan saldo tahun berjalan (menurut zona waktu masing-masing perusahaan). */
  async syncAll(now = new Date(), companyIds?: string[]) {
    const companies = await this.prisma.company.findMany({
      where: companyIds ? { id: { in: companyIds } } : {},
      select: { id: true },
    });
    const results = [];
    for (const company of companies) {
      const { year } = await this.balances.currentYearMonth(company.id, now);
      results.push({
        companyId: company.id,
        year,
        ...(await this.balances.sync(company.id, year, { now })),
      });
    }
    return results;
  }
}

@Processor(LEAVE_QUEUE, { concurrency: 1 })
export class LeaveJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(LeaveJobsProcessor.name);

  constructor(private readonly maintenance: LeaveMaintenanceService) {
    super();
  }

  async process(_job: Job) {
    const results = await this.maintenance.syncAll();
    this.logger.log(`Saldo cuti disegarkan: ${JSON.stringify(results)}`);
    return results;
  }
}
