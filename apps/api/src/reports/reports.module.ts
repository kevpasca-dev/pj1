import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { RequestsModule } from '../requests/requests.module.js';
import { DashboardService } from './dashboard.service.js';
import {
  REPORT_EXPORT_QUEUE,
  ReportExportProcessor,
  ReportExportService,
} from './report-export.service.js';
import { DashboardController, ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Dasbor & laporan (Fase 9). */
@Module({
  imports: [RequestsModule, BullModule.registerQueue({ name: REPORT_EXPORT_QUEUE })],
  controllers: [ReportsController, DashboardController],
  providers: [ReportsService, DashboardService, ReportExportService, ReportExportProcessor],
})
export class ReportsModule {}
