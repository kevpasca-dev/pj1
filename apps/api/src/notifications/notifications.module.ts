import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { NotificationEventsService } from './notification-events.service.js';
import {
  NOTIFICATION_JOBS_QUEUE,
  NotificationJobScheduler,
  NotificationJobsProcessor,
  ReminderService,
} from './notification-jobs.service.js';
import { NotificationMailProcessor } from './notification-mail.processor.js';
import { NotificationsController } from './notifications.controller.js';
import { NOTIFICATION_MAIL_QUEUE, NotificationsService } from './notifications.service.js';
import { PUSH_SENDER, PushService, webPushSender } from './push.service.js';

/** Notifikasi in-app, SSE, email antrean, Web Push & pengingat absen (Fase 8). */
@Global()
@Module({
  imports: [
    BullModule.registerQueue({ name: NOTIFICATION_MAIL_QUEUE }, { name: NOTIFICATION_JOBS_QUEUE }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationEventsService,
    { provide: PUSH_SENDER, useValue: webPushSender },
    PushService,
    NotificationsService,
    NotificationMailProcessor,
    ReminderService,
    NotificationJobScheduler,
    NotificationJobsProcessor,
  ],
  exports: [NotificationsService, ReminderService, PushService],
})
export class NotificationsModule {}
