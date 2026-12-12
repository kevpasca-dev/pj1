import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type AttendanceStatus, uuidv7 } from '@hris/database';
import { addDays, resolveCompanySettings, zonedDate } from '@hris/shared';
import type { Job, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { dateKey, dateValue } from '../common/dates.js';
import { REDIS } from '../common/redis/redis.module.js';
import { StorageService } from '../common/storage/storage.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CHECKOUT_GRACE_MIN, shiftForDate, shiftWindow } from '../scheduling/schedule-core.js';
import { loadAssignments, loadHolidays } from '../scheduling/schedule-data.js';

export const ATTENDANCE_QUEUE = 'attendance-maintenance';
/** Sesi tanpa shift dianggap lupa check-out setelah sekian jam. */
export const NO_SHIFT_FORGOT_HOURS = 16;
const BATCH = 500;

export interface CloseDayResult {
  companyId: string;
  date: string;
  created: Partial<Record<AttendanceStatus, number>>;
}

/**
 * Pemeliharaan absensi (T-06.12, T-06.08):
 * - `closeOpenSessions`: check-in tanpa check-out setelah jam pulang + toleransi → LUPA_CHECKOUT.
 * - `closeDays`: untuk "kemarin" (zona waktu perusahaan) buat baris TIDAK_HADIR / CUTI / LIBUR
 *   bagi karyawan berjadwal tanpa absensi. Sekali per perusahaan per tanggal.
 * - `purgePhotos`: hapus foto bukti melewati masa retensi.
 */
@Injectable()
export class AttendanceMaintenanceService {
  private readonly logger = new Logger(AttendanceMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async closeOpenSessions(now = new Date(), companyIds?: string[]): Promise<number> {
    const open = await this.prisma.attendance.findMany({
      where: {
        checkInAt: { not: null, lt: new Date(now.getTime() - 2 * 3_600_000) },
        checkOutAt: null,
        status: { not: 'FORGOT_CHECKOUT' },
        ...(companyIds ? { employee: { companyId: { in: companyIds } } } : {}),
      },
      take: BATCH * 4,
      select: {
        id: true,
        workDate: true,
        checkInAt: true,
        shift: {
          select: {
            id: true,
            code: true,
            name: true,
            startMinute: true,
            endMinute: true,
            crossesMidnight: true,
            lateToleranceMin: true,
            earlyCheckinMin: true,
            breakMinutes: true,
            color: true,
          },
        },
        employee: {
          select: {
            company: { select: { timezone: true } },
            workLocation: { select: { timezone: true } },
          },
        },
      },
    });
    const expired = open.filter((a) => {
      const tz = a.employee.workLocation?.timezone ?? a.employee.company.timezone;
      const deadline = a.shift
        ? shiftWindow(dateKey(a.workDate), a.shift, tz).end.getTime() + CHECKOUT_GRACE_MIN * 60_000
        : a.checkInAt!.getTime() + NO_SHIFT_FORGOT_HOURS * 3_600_000;
      return now.getTime() > deadline;
    });
    if (!expired.length) return 0;
    const result = await this.prisma.attendance.updateMany({
      where: { id: { in: expired.map((a) => a.id) }, checkOutAt: null },
      data: { status: 'FORGOT_CHECKOUT' },
    });
    return result.count;
  }

  async closeDays(now = new Date(), options: { companyIds?: string[]; force?: boolean } = {}) {
    const companies = await this.prisma.company.findMany({
      where: options.companyIds ? { id: { in: options.companyIds } } : {},
      select: { id: true, timezone: true, settings: true },
    });
    const results: CloseDayResult[] = [];
    for (const company of companies) {
      if (!resolveCompanySettings(company.settings).attendance.autoAbsent) continue;
      const date = addDays(zonedDate(now, company.timezone), -1);
      if (!options.force) {
        const fresh = await this.redis.set(
          `attendance:closed:${company.id}:${date}`,
          '1',
          'EX',
          3 * 86_400,
          'NX',
        );
        if (fresh !== 'OK') continue;
      }
      results.push({ companyId: company.id, date, created: await this.closeDay(company.id, date) });
    }
    return results;
  }

  private async closeDay(companyId: string, date: string) {
    const day = dateValue(date);
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId,
        joinDate: { lte: day },
        attendances: { none: { workDate: day } },
        attendanceLogs: { none: { workDate: day, type: 'IN', result: 'PENDING_REVIEW' } },
      },
      select: { id: true },
    });
    const ids = employees.map((e) => e.id);
    const created: Partial<Record<AttendanceStatus, number>> = {};
    if (!ids.length) return created;
    const [assignments, holidays, leaves] = await Promise.all([
      loadAssignments(this.prisma, ids, date, date),
      loadHolidays(this.prisma, [companyId], date, date),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId: { in: ids },
          status: 'APPROVED',
          halfDay: false,
          startDate: { lte: day },
          endDate: { gte: day },
        },
        select: {
          id: true,
          employeeId: true,
          leaveType: { select: { attendanceStatus: true } },
        },
      }),
    ]);
    const leaveOf = new Map(leaves.map((l) => [l.employeeId, l]));
    const holiday = holidays.has(`${companyId}|${date}`);
    const rows: {
      id: string;
      employeeId: string;
      workDate: Date;
      status: AttendanceStatus;
      shiftId: string | null;
      leaveRequestId: string | null;
      note: string;
    }[] = [];
    for (const id of ids) {
      const shift = shiftForDate(assignments.get(id) ?? [], date).shift;
      const leave = leaveOf.get(id);
      const status: AttendanceStatus | null = leave
        ? leave.leaveType.attendanceStatus
        : shift
          ? holiday
            ? 'HOLIDAY'
            : 'ABSENT'
          : null;
      if (!status) continue;
      created[status] = (created[status] ?? 0) + 1;
      rows.push({
        id: uuidv7(),
        employeeId: id,
        workDate: day,
        status,
        shiftId: shift?.id ?? null,
        leaveRequestId: leave?.id ?? null,
        note: 'Ditandai otomatis oleh sistem',
      });
    }
    for (let i = 0; i < rows.length; i += BATCH) {
      await this.prisma.attendance.createMany({
        data: rows.slice(i, i + BATCH),
        skipDuplicates: true,
      });
    }
    return created;
  }

  async purgePhotos(now = new Date(), companyIds?: string[]): Promise<number> {
    const companies = await this.prisma.company.findMany({
      where: companyIds ? { id: { in: companyIds } } : {},
      select: { id: true, settings: true },
    });
    let purged = 0;
    for (const company of companies) {
      const days = resolveCompanySettings(company.settings).attendance.photoRetentionDays;
      const cutoff = new Date(now.getTime() - days * 86_400_000);
      for (;;) {
        const logs = await this.prisma.attendanceLog.findMany({
          where: {
            photoKey: { not: null },
            occurredAt: { lt: cutoff },
            OR: [
              { employee: { companyId: company.id } },
              { kioskUser: { kioskLocation: { companyId: company.id } } },
            ],
          },
          take: BATCH,
          select: { id: true, photoKey: true },
        });
        if (!logs.length) break;
        for (const log of logs) {
          await this.storage.delete('attendance', log.photoKey!).catch((error: Error) => {
            this.logger.warn(`Foto ${log.photoKey} gagal dihapus: ${error.message}`);
          });
        }
        await this.prisma.attendanceLog.updateMany({
          where: { id: { in: logs.map((l) => l.id) } },
          data: { photoKey: null },
        });
        purged += logs.length;
        if (logs.length < BATCH) break;
      }
    }
    return purged;
  }
}

/** Mendaftarkan jadwal job berulang saat aplikasi siap (bisa dimatikan: ATTENDANCE_JOBS=false). */
@Injectable()
export class AttendanceJobScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(AttendanceJobScheduler.name);

  constructor(
    @InjectQueue(ATTENDANCE_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.get('ATTENDANCE_JOBS', { infer: true })) return;
    try {
      await this.queue.upsertJobScheduler(
        'attendance-close',
        { every: 15 * 60_000 },
        { name: 'close' },
      );
      await this.queue.upsertJobScheduler(
        'attendance-purge-photos',
        { pattern: '30 2 * * *' },
        { name: 'purge-photos' },
      );
    } catch (error) {
      this.logger.error(`Gagal mendaftarkan job absensi: ${(error as Error).message}`);
    }
  }
}

@Processor(ATTENDANCE_QUEUE, { concurrency: 1 })
export class AttendanceJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(AttendanceJobsProcessor.name);

  constructor(private readonly maintenance: AttendanceMaintenanceService) {
    super();
  }

  async process(job: Job) {
    if (job.name === 'purge-photos') {
      const purged = await this.maintenance.purgePhotos();
      if (purged) this.logger.log(`${purged} foto absen melewati retensi dihapus`);
      return { purged };
    }
    const forgot = await this.maintenance.closeOpenSessions();
    const closed = await this.maintenance.closeDays();
    if (forgot || closed.length) {
      this.logger.log(`Lupa check-out: ${forgot}; tutup hari: ${JSON.stringify(closed)}`);
    }
    return { forgot, closed };
  }
}
