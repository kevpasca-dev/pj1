import { getQueueToken } from '@nestjs/bullmq';
import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { ATTENDANCE_QUEUE } from '../attendance/attendance-jobs.service.js';
import { EMPLOYEE_IMPORT_QUEUE } from '../employees/import/employee-import.js';
import { NOTIFICATION_JOBS_QUEUE } from '../notifications/notification-jobs.service.js';
import { NOTIFICATION_MAIL_QUEUE } from '../notifications/notifications.service.js';
import { PRIVACY_QUEUE } from '../privacy/privacy-jobs.js';
import { REPORT_EXPORT_QUEUE } from '../reports/report-export.service.js';
import { LEAVE_QUEUE } from '../requests/leave-jobs.service.js';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';

/** Antrean yang dipantau (nama sama dengan `BullModule.registerQueue`). */
const QUEUES = [
  ATTENDANCE_QUEUE,
  EMPLOYEE_IMPORT_QUEUE,
  NOTIFICATION_MAIL_QUEUE,
  NOTIFICATION_JOBS_QUEUE,
  PRIVACY_QUEUE,
  REPORT_EXPORT_QUEUE,
  LEAVE_QUEUE,
];

@Global()
@Module({
  controllers: [MetricsController],
  providers: [MetricsService],
  exports: [MetricsService],
})
export class MetricsModule implements OnModuleInit {
  constructor(
    private readonly metrics: MetricsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.metrics.setQueueCountsProvider(async () => {
      const result: Record<string, Record<string, number>> = {};
      for (const name of QUEUES) {
        let queue: Queue | undefined;
        try {
          queue = this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
        } catch {
          continue;
        }
        result[name] = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
      }
      return result;
    });
  }
}
