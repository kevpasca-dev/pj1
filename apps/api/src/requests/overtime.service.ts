import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { type Prisma, type TransactionClient, uuidv7 } from '@hris/database';
import {
  addDays,
  type CreateOvertimeRequestInput,
  type ListMyRequestsQuery,
  type ListRequestsQuery,
  OVERTIME_MAX_MINUTES,
  zonedDate,
  zonedDateTime,
  formatTimeOfDay,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { shiftWindow } from '../scheduling/schedule-core.js';
import { SHIFT_SELECT } from '../scheduling/shifts.service.js';
import { type ApprovalHandler, ApprovalService, type ApprovalSubject } from './approval.service.js';
import {
  assertRequestAccess,
  canAdminister,
  notFound,
  requestScopeWhere,
  selfEmployeeId,
  yearRange,
} from './request-access.js';
import { overtimeInterval, verifyOvertime } from './request-core.js';

/** Pengajuan lembur bisa sebelum (rencana) atau sesudah (realisasi) sejauh ini. */
export const OVERTIME_WINDOW_DAYS = 30;

const OVERTIME_SELECT = {
  id: true,
  employeeId: true,
  workDate: true,
  startAt: true,
  endAt: true,
  minutes: true,
  verifiedMinutes: true,
  reason: true,
  status: true,
  decidedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  employee: {
    select: {
      id: true,
      fullName: true,
      employeeNo: true,
      companyId: true,
      company: { select: { timezone: true } },
      workLocation: { select: { timezone: true } },
    },
  },
} satisfies Prisma.OvertimeRequestSelect;

type OvertimeRecord = Prisma.OvertimeRequestGetPayload<{ select: typeof OVERTIME_SELECT }>;

const timeZoneOf = (r: OvertimeRecord) =>
  r.employee.workLocation?.timezone ?? r.employee.company.timezone;

interface ActualAttendance {
  checkInAt: Date | null;
  checkOutAt: Date | null;
  verifiedMinutes: number | null;
}

/**
 * Lembur (T-07.06): diajukan dengan jam lokal, lalu dicocokkan dengan jam absen aktual.
 * `verifiedMinutes` = irisan lembur dengan kehadiran di luar jam shift; dihitung saat disetujui
 * dan disegarkan setiap kali dibaca (mis. setelah check-out atau koreksi).
 */
@Injectable()
export class OvertimeService
  implements OnModuleInit, ApprovalHandler<Map<string, ActualAttendance>>
{
  readonly type = 'OVERTIME' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalService,
  ) {}

  onModuleInit() {
    this.approvals.register(this);
  }

  async create(actor: AuthUser, input: CreateOvertimeRequestInput) {
    const employeeId = selfEmployeeId(actor);
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        company: { select: { timezone: true } },
        workLocation: { select: { timezone: true } },
      },
    });
    if (!employee) notFound('Karyawan');
    const timeZone = employee.workLocation?.timezone ?? employee.company.timezone;
    const today = zonedDate(new Date(), timeZone);
    if (
      input.workDate < addDays(today, -OVERTIME_WINDOW_DAYS) ||
      input.workDate > addDays(today, OVERTIME_WINDOW_DAYS)
    ) {
      throw new BadRequestException({
        message: `Tanggal lembur maksimal ${OVERTIME_WINDOW_DAYS} hari sebelum/sesudah hari ini`,
        code: 'DATE_OUT_OF_RANGE',
      });
    }
    const interval = overtimeInterval(input.workDate, input.startTime, input.endTime, timeZone);
    if (interval.minutes > OVERTIME_MAX_MINUTES) {
      throw new BadRequestException({
        message: `Durasi lembur maksimal ${OVERTIME_MAX_MINUTES / 60} jam`,
        code: 'OVERTIME_TOO_LONG',
      });
    }
    const overlap = await this.prisma.overtimeRequest.findFirst({
      where: {
        employeeId,
        status: { in: ['PENDING', 'APPROVED'] },
        startAt: { lt: interval.endAt },
        endAt: { gt: interval.startAt },
      },
      select: { id: true },
    });
    if (overlap) {
      throw new ConflictException({
        message: 'Sudah ada pengajuan lembur yang beririsan dengan jam ini',
        code: 'OVERTIME_OVERLAP',
      });
    }
    const steps = await this.approvals.plan(employee.companyId, employeeId, 'OVERTIME');
    const id = uuidv7();
    await this.prisma.$transaction(async (tx) => {
      await tx.overtimeRequest.create({
        data: {
          id,
          employeeId,
          workDate: dateValue(input.workDate),
          startAt: interval.startAt,
          endAt: interval.endAt,
          minutes: interval.minutes,
          reason: input.reason,
        },
      });
      await this.approvals.start(
        tx,
        { type: 'OVERTIME', requestId: id, companyId: employee.companyId, employeeId },
        steps,
      );
    });
    this.approvals.announce('OVERTIME', id);
    return this.detail(actor, id);
  }

  // ------------------------------------------------------------------ verifikasi

  /** Jam absen aktual & menit terverifikasi per pengajuan. */
  private async actuals(records: OvertimeRecord[]): Promise<Map<string, ActualAttendance>> {
    const result = new Map<string, ActualAttendance>();
    if (!records.length) return result;
    const attendances = await this.prisma.attendance.findMany({
      where: {
        OR: records.map((r) => ({ employeeId: r.employeeId, workDate: r.workDate })),
      },
      select: {
        employeeId: true,
        workDate: true,
        checkInAt: true,
        checkOutAt: true,
        shift: { select: SHIFT_SELECT },
      },
    });
    const byKey = new Map(attendances.map((a) => [`${a.employeeId}|${dateKey(a.workDate)}`, a]));
    for (const r of records) {
      const a = byKey.get(`${r.employeeId}|${dateKey(r.workDate)}`);
      const window = a?.shift ? shiftWindow(dateKey(r.workDate), a.shift, timeZoneOf(r)) : null;
      result.set(r.id, {
        checkInAt: a?.checkInAt ?? null,
        checkOutAt: a?.checkOutAt ?? null,
        verifiedMinutes: verifyOvertime({
          startAt: r.startAt,
          endAt: r.endAt,
          checkInAt: a?.checkInAt ?? null,
          checkOutAt: a?.checkOutAt ?? null,
          shift: window ? { start: window.start, end: window.end } : null,
        }),
      });
    }
    return result;
  }

  /** Simpan ulang menit terverifikasi lembur yang disetujui bila berubah. */
  private async persistVerified(records: OvertimeRecord[], actuals: Map<string, ActualAttendance>) {
    for (const r of records) {
      const verified = actuals.get(r.id)?.verifiedMinutes ?? null;
      if (r.status === 'APPROVED' && verified !== r.verifiedMinutes) {
        await this.prisma.overtimeRequest.update({
          where: { id: r.id },
          data: { verifiedMinutes: verified },
        });
        r.verifiedMinutes = verified;
      }
    }
  }

  /** Dipanggil setelah koreksi absensi disetujui. */
  async refreshFor(employeeId: string, workDate: string) {
    const records = await this.prisma.overtimeRequest.findMany({
      where: { employeeId, workDate: dateValue(workDate), status: 'APPROVED' },
      select: OVERTIME_SELECT,
    });
    await this.persistVerified(records, await this.actuals(records));
  }

  // ------------------------------------------------------------------ baca

  private async toDtos(records: OvertimeRecord[]) {
    const [history, actuals] = await Promise.all([
      this.approvals.history(
        'OVERTIME',
        records.map((r) => r.id),
      ),
      this.actuals(records),
    ]);
    await this.persistVerified(records, actuals);
    return records.map((r) => {
      const tz = timeZoneOf(r);
      const actual = actuals.get(r.id);
      return {
        id: r.id,
        kind: 'OVERTIME' as const,
        employee: {
          id: r.employee.id,
          fullName: r.employee.fullName,
          employeeNo: r.employee.employeeNo,
        },
        workDate: dateKey(r.workDate),
        startAt: r.startAt,
        endAt: r.endAt,
        startTime: formatTimeOfDay(zonedDateTime(r.startAt, tz).minute),
        endTime: formatTimeOfDay(zonedDateTime(r.endAt, tz).minute),
        minutes: r.minutes,
        verifiedMinutes:
          r.status === 'APPROVED' ? r.verifiedMinutes : (actual?.verifiedMinutes ?? null),
        actualCheckInAt: actual?.checkInAt ?? null,
        actualCheckOutAt: actual?.checkOutAt ?? null,
        reason: r.reason,
        status: r.status,
        decidedAt: r.decidedAt,
        cancelledAt: r.cancelledAt,
        cancelReason: r.cancelReason,
        createdAt: r.createdAt,
        approvals: history.get(r.id) ?? [],
      };
    });
  }

  async listMine(actor: AuthUser, query: ListMyRequestsQuery) {
    return this.page({ employeeId: selfEmployeeId(actor) }, query);
  }

  async list(actor: AuthUser, query: ListRequestsQuery) {
    const company = actor.companyId ?? query.companyId;
    return this.page(
      {
        AND: [
          requestScopeWhere(actor),
          company ? { employee: { companyId: company } } : {},
          query.employeeId ? { employeeId: query.employeeId } : {},
          query.search
            ? {
                employee: {
                  OR: [
                    { fullName: { contains: query.search, mode: 'insensitive' as const } },
                    { employeeNo: { contains: query.search, mode: 'insensitive' as const } },
                  ],
                },
              }
            : {},
        ],
      },
      query,
    );
  }

  private async page(base: Prisma.OvertimeRequestWhereInput, query: ListMyRequestsQuery) {
    const where: Prisma.OvertimeRequestWhereInput = {
      AND: [
        base,
        query.status ? { status: query.status } : {},
        query.year ? { workDate: yearRange(query.year) } : {},
      ],
    };
    const [total, records] = await Promise.all([
      this.prisma.overtimeRequest.count({ where }),
      this.prisma.overtimeRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: OVERTIME_SELECT,
      }),
    ]);
    return {
      items: await this.toDtos(records),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  private async findAccessible(actor: AuthUser, id: string) {
    const record = await this.prisma.overtimeRequest.findFirst({
      where: { id, ...(actor.companyId ? { employee: { companyId: actor.companyId } } : {}) },
      select: OVERTIME_SELECT,
    });
    if (!record) notFound('Pengajuan lembur');
    await assertRequestAccess(this.prisma, actor, 'OVERTIME', id, record.employeeId);
    return record;
  }

  async detail(actor: AuthUser, id: string) {
    const [dto] = await this.toDtos([await this.findAccessible(actor, id)]);
    return dto!;
  }

  async cancel(actor: AuthUser, id: string, reason: string) {
    const record = await this.findAccessible(actor, id);
    const isOwner = record.employeeId === actor.employeeId;
    const admin = canAdminister(actor);
    if (!isOwner && !admin) {
      throw new ForbiddenException({
        message: 'Hanya pemohon atau HR yang dapat membatalkan pengajuan',
        code: 'CANCEL_FORBIDDEN',
      });
    }
    if (record.status !== 'PENDING' && record.status !== 'APPROVED') {
      throw new ConflictException({
        message: 'Pengajuan ini sudah tidak dapat dibatalkan',
        code: 'NOT_CANCELLABLE',
      });
    }
    if (record.status === 'APPROVED' && !admin && record.startAt <= new Date()) {
      throw new ConflictException({
        message: 'Lembur yang sudah dimulai hanya dapat dibatalkan oleh HR',
        code: 'OVERTIME_ALREADY_STARTED',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.overtimeRequest.updateMany({
        where: { id, status: record.status },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Status pengajuan berubah; muat ulang halaman',
          code: 'STATUS_CHANGED',
        });
      }
      await this.approvals.cancel(tx, 'OVERTIME', id);
    });
    return this.detail(actor, id);
  }

  // ------------------------------------------------------------------ handler persetujuan

  async prepare(requestId: string) {
    const record = await this.prisma.overtimeRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: OVERTIME_SELECT,
    });
    return this.actuals([record]);
  }

  async onApproved(
    tx: TransactionClient,
    requestId: string,
    _actor: AuthUser,
    prepared: Map<string, ActualAttendance>,
  ) {
    const updated = await tx.overtimeRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        decidedAt: new Date(),
        verifiedMinutes: prepared.get(requestId)?.verifiedMinutes ?? null,
      },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        message: 'Pengajuan sudah dibatalkan atau diputuskan',
        code: 'STATUS_CHANGED',
      });
    }
  }

  async onRejected(tx: TransactionClient, requestId: string) {
    const updated = await tx.overtimeRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: { status: 'REJECTED', decidedAt: new Date() },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        message: 'Pengajuan sudah dibatalkan atau diputuskan',
        code: 'STATUS_CHANGED',
      });
    }
  }

  async summarize(requestIds: string[]) {
    const records = await this.prisma.overtimeRequest.findMany({
      where: { id: { in: requestIds }, status: 'PENDING' },
      select: OVERTIME_SELECT,
    });
    const actuals = await this.actuals(records);
    return new Map<string, ApprovalSubject>(
      records.map((r) => {
        const tz = timeZoneOf(r);
        const start = formatTimeOfDay(zonedDateTime(r.startAt, tz).minute);
        const end = formatTimeOfDay(zonedDateTime(r.endAt, tz).minute);
        const actual = actuals.get(r.id);
        return [
          r.id,
          {
            employee: {
              id: r.employee.id,
              fullName: r.employee.fullName,
              employeeNo: r.employee.employeeNo,
            },
            title: `Lembur ${Math.floor(r.minutes / 60)} j ${r.minutes % 60} m`,
            detail: `${dateKey(r.workDate)} · ${start}–${end}`,
            submittedAt: r.createdAt,
            data: {
              workDate: dateKey(r.workDate),
              startTime: start,
              endTime: end,
              minutes: r.minutes,
              verifiedMinutes: actual?.verifiedMinutes ?? null,
              actualCheckInAt: actual?.checkInAt ?? null,
              actualCheckOutAt: actual?.checkOutAt ?? null,
              reason: r.reason,
            },
          },
        ];
      }),
    );
  }
}
