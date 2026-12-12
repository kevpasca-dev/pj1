import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FaceModule } from '../face/face.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { AttendanceEventsService } from './attendance-events.service.js';
import {
  ATTENDANCE_QUEUE,
  AttendanceJobScheduler,
  AttendanceJobsProcessor,
  AttendanceMaintenanceService,
} from './attendance-jobs.service.js';
import { AttendanceQueryService } from './attendance-query.service.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService, PASSIVE_ANTI_SPOOF } from './attendance.service.js';
import { ChallengeService } from './challenge.service.js';
import { KioskController } from './kiosk.controller.js';
import { NO_PASSIVE_ANTI_SPOOF } from './liveness.js';

@Module({
  imports: [FaceModule, SchedulingModule, BullModule.registerQueue({ name: ATTENDANCE_QUEUE })],
  controllers: [AttendanceController, KioskController],
  providers: [
    AttendanceService,
    AttendanceQueryService,
    AttendanceEventsService,
    AttendanceMaintenanceService,
    AttendanceJobScheduler,
    AttendanceJobsProcessor,
    ChallengeService,
    // Anti-spoof pasif berbasis model (MiniFASNet) dipasang di sini bila sudah tersedia.
    { provide: PASSIVE_ANTI_SPOOF, useValue: NO_PASSIVE_ANTI_SPOOF },
  ],
  exports: [AttendanceService, AttendanceMaintenanceService],
})
export class AttendanceModule {}
