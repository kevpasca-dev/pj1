import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FaceModule } from '../face/face.module.js';
import { PRIVACY_QUEUE, PrivacyJobScheduler, PrivacyJobsProcessor } from './privacy-jobs.js';
import { PrivacyController } from './privacy.controller.js';
import { PrivacyService } from './privacy.service.js';

/** Hak subjek data (ekspor, hapus biometrik) & job retensi (T-10.05, T-10.06). */
@Module({
  imports: [AuthModule, FaceModule, BullModule.registerQueue({ name: PRIVACY_QUEUE })],
  controllers: [PrivacyController],
  providers: [PrivacyService, PrivacyJobScheduler, PrivacyJobsProcessor],
  exports: [PrivacyService],
})
export class PrivacyModule {}
