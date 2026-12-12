import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { addDays, NotificationType, resolveCompanySettings, zonedDate } from '@hris/shared';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { dateKey, dateValue } from '../common/dates.js';
import { REDIS } from '../common/redis/redis.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { shiftForDate, shiftWindow } from '../scheduling/schedule-core.js';
import { loadAssignments, loadHolidays } from '../scheduling/schedule-data.js';
import { NotificationsService } from './notifications.service.js';
import { checkInReminderDue, checkOutReminderDue, localClock } from './reminders.js';

export const NOTIFICATION_JOBS_QUEUE = 'notification-jobs';

/** Mendaftarkan job pengingat tiap 5 menit (NOTIFICATION_JOBS=false untuk mematikan). */
@Injectable()
export class NotificationJobScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationJobScheduler.name);

  constructor(
    @InjectQueue(NOTIFICATION_JOBS_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.get('NOTIFICATION_JOBS', { infer: true })) return;
    try {
      await this.queue.upsertJobScheduler(
        'attendance-reminders',
        { pattern: '*/5 * * * *' },
        { name: 'reminders' },
      );
    } catch (error) {
      this.logger.error(`Gagal mendaftarkan job pengingat: ${(error as Error).message}`);
    }
  }
}

/**
 * Pengingat absen (T-08.05): masuk N menit sebelum shift bila belum check-in, dan pulang
 * N menit setelah jam pulang bila sudah masuk tetapi belum check-out. Hari libur dan cuti
 * yang disetujui dilewati. Tiap pengingat hanya dikirim sekali (kunci Redis NX).
 */
@Injectable()
export class ReminderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async run(now = new Date(), companyIds?: string[]) {
    const companies = await this.prisma.company.findMany({
      where: companyIds ? { id: { in: companyIds } } : {},
      select: { id: true, timezone: true, settings: true },
    });
    let checkIn = 0;
    let checkOut = 0;
    for (const company of companies) {
      const { checkInReminderMin, checkOutReminderMin } = resolveCompanySettings(
        company.settings,
      ).notifications;
      if (checkInReminderMin <= 0 && checkOutReminderMin <= 0) continue;
      const result = await this.runCompany(company, now, checkInReminderMin, checkOutReminderMin);
      checkIn += result.checkIn;
      checkOut += result.checkOut;
    }
    return { checkIn, checkOut };
  }

  private async runCompany(
    company: { id: string; timezone: string },
    now: Date,
    inMin: number,
    outMin: number,
  ) {
    const employees = await this.prisma.employee.findMany({
      where: { companyId: company.id, user: { isActive: true } },
      select: {
        id: true,
        user: { select: { id: true } },
        workLocation: { select: { timezone: true } },
      },
    });
    if (!employees.length) return { checkIn: 0, checkOut: 0 };
    const today = zonedDate(now, company.timezone);
    const from = addDays(today, -1);
    const to = addDays(today, 1);
    const ids = employees.map((e) => e.id);
    const [assignments, holidays, attendances, leaves] = await Promise.all([
      loadAssignments(this.prisma, ids, from, to),
      loadHolidays(this.prisma, [company.id], from, to),
      this.prisma.attendance.findMany({
        where: { employeeId: { in: ids }, workDate: { gte: dateValue(from), lte: dateValue(to) } },
        select: {
          employeeId: true,
          workDate: true,
          checkInAt: true,
          checkOutAt: true,
          leaveRequestId: true,
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId: { in: ids },
          status: 'APPROVED',
          halfDay: false,
          startDate: { lte: dateValue(to) },
          endDate: { gte: dateValue(from) },
        },
        select: { employeeId: true, startDate: true, endDate: true },
      }),
    ]);
    const attendanceOf = new Map(
      attendances.map((a) => [`${a.employeeId}|${dateKey(a.workDate)}`, a]),
    );
    const onLeave = (employeeId: string, date: string) =>
      leaves.some(
        (l) =>
          l.employeeId === employeeId && dateKey(l.startDate) <= date && dateKey(l.endDate) >= date,
      );

    let checkIn = 0;
    let checkOut = 0;
    for (const employee of employees) {
      const userId = employee.user?.id;
      if (!userId) continue;
      const tz = employee.workLocation?.timezone ?? company.timezone;
      for (const date of [addDays(today, -1), today, addDays(today, 1)]) {
        const day = shiftForDate(assignments.get(employee.id) ?? [], date);
        if (!day.shift || holidays.has(`${company.id}|${date}`) || onLeave(employee.id, date)) {
          continue;
        }
        const window = shiftWindow(date, day.shift, tz);
        const attendance = attendanceOf.get(`${employee.id}|${date}`);
        if (
          checkInReminderDue(now, window, inMin) &&
          !attendance?.checkInAt &&
          !attendance?.leaveRequestId &&
          (await this.once(`reminder:in:${employee.id}:${date}`))
        ) {
          checkIn++;
          await this.notifications.notify([userId], {
            type: NotificationType.CHECK_IN_REMINDER,
            title: 'Jangan lupa absen masuk',
            body: `Shift ${day.shift.name} dimulai pukul ${localClock(window.start, tz)}.`,
            url: '/absensi',
            data: { workDate: date },
          });
        }
        if (
          checkOutReminderDue(now, window, outMin) &&
          attendance?.checkInAt &&
          !attendance.checkOutAt &&
          (await this.once(`reminder:out:${employee.id}:${date}`))
        ) {
          checkOut++;
          await this.notifications.notify([userId], {
            type: NotificationType.CHECK_OUT_REMINDER,
            title: 'Anda belum absen pulang',
            body: `Shift ${day.shift.name} berakhir pukul ${localClock(window.end, tz)}. Lakukan check-out atau ajukan koreksi.`,
            url: '/absensi',
            data: { workDate: date },
          });
        }
      }
    }
    return { checkIn, checkOut };
  }

  private async once(key: string) {
    const result = await this.redis.set(key, '1', 'EX', 3 * 24 * 3600, 'NX');
    return result === 'OK';
  }
}

@Processor(NOTIFICATION_JOBS_QUEUE, { concurrency: 1 })
export class NotificationJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationJobsProcessor.name);

  constructor(private readonly reminders: ReminderService) {
    super();
  }

  async process(_job: Job) {
    const result = await this.reminders.run();
    if (result.checkIn || result.checkOut) {
      this.logger.log(`Pengingat terkirim: ${JSON.stringify(result)}`);
    }
    return result;
  }
}
