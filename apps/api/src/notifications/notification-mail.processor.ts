import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { MailService } from '../common/mail/mail.service.js';
import { NOTIFICATION_MAIL_QUEUE, type NotificationMailJob } from './notifications.service.js';

/** Pengirim email notifikasi dari antrean (retry eksponensial bila SMTP gagal). */
@Processor(NOTIFICATION_MAIL_QUEUE, { concurrency: 2 })
export class NotificationMailProcessor extends WorkerHost {
  constructor(private readonly mail: MailService) {
    super();
  }

  async process(job: Job<NotificationMailJob>) {
    const { to, name, title, body, url } = job.data;
    await this.mail.sendNotification(to, name, title, body, url);
  }
}
