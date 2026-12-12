import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { ApprovalFlowsService } from './approval-flows.service.js';
import { ApprovalService } from './approval.service.js';
import { DelegationsService } from './delegations.service.js';
import { RequestAttachmentService } from './attachments.js';
import { CorrectionsService } from './corrections.service.js';
import { LeaveBalanceService } from './leave-balance.service.js';
import {
  LEAVE_QUEUE,
  LeaveJobScheduler,
  LeaveJobsProcessor,
  LeaveMaintenanceService,
} from './leave-jobs.service.js';
import { LeaveRequestsService } from './leave-requests.service.js';
import { LeaveTypesService } from './leave-types.service.js';
import { OvertimeService } from './overtime.service.js';
import {
  ApprovalFlowsController,
  ApprovalsController,
  CorrectionsController,
  LeaveController,
  OvertimeController,
} from './requests.controller.js';

/** Cuti, izin, lembur, koreksi absensi + mesin persetujuan (Fase 7). */
@Module({
  imports: [AttendanceModule, BullModule.registerQueue({ name: LEAVE_QUEUE })],
  controllers: [
    LeaveController,
    OvertimeController,
    CorrectionsController,
    ApprovalsController,
    ApprovalFlowsController,
  ],
  providers: [
    ApprovalService,
    ApprovalFlowsService,
    DelegationsService,
    RequestAttachmentService,
    LeaveTypesService,
    LeaveBalanceService,
    LeaveRequestsService,
    OvertimeService,
    CorrectionsService,
    LeaveMaintenanceService,
    LeaveJobScheduler,
    LeaveJobsProcessor,
  ],
  exports: [ApprovalService, LeaveBalanceService, LeaveMaintenanceService],
})
export class RequestsModule {}
