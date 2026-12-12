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
  CORRECTION_BACKDATE_MAX_DAYS,
  type CreateCorrectionInput,
  formatTimeOfDay,
  type ListMyRequestsQuery,
  type ListRequestsQuery,
  zonedDate,
  zonedDateTime,
  zonedTimeToUtc,
} from '@hris/shared';
import { AttendanceService, type PreparedTimes } from '../attendance/attendance.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type ApprovalHandler,
  ApprovalService,
  type ApprovalSubject,
  type DecisionOutcome,
} from './approval.service.js';
import { RequestAttachmentService, type UploadedAttachment } from './attachments.js';
import { OvertimeService } from './overtime.service.js';
import {
  assertRequestAccess,
  canAdminister,
  notFound,
  requestScopeWhere,
  selfEmployeeId,
  yearRange,
} from './request-access.js';
import { clockMinutes } from './request-core.js';

const CORRECTION_SELECT = {
  id: true,
  employeeId: true,
  attendanceId: true,
  workDate: true,
  requestedCheckIn: true,
  requestedCheckOut: true,
  reason: true,
  attachmentKey: true,
  status: true,
  decidedAt: true,
  cancelledAt: true,
  createdAt: true,
  attendance: { select: { checkInAt: true, checkOutAt: true, status: true } },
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
} satisfies Prisma.AttendanceCorrectionSelect;

type CorrectionRecord = Prisma.AttendanceCorrectionGetPayload<{ select: typeof CORRECTION_SELECT }>;

const timeZoneOf = (r: { employee: CorrectionRecord['employee'] }) =>
  r.employee.workLocation?.timezone ?? r.employee.company.timezone;

/**
 * Koreksi absensi (T-07.07): karyawan mengajukan jam masuk/pulang yang benar untuk tanggal lampau
 * (maks. 30 hari). Setelah persetujuan akhir, jam diterapkan ke `attendances` (status & durasi
 * dihitung ulang) dan dicatat sebagai log MANUAL; lembur hari itu diverifikasi ulang.
 */
@Injectable()
export class CorrectionsService implements OnModuleInit, ApprovalHandler<PreparedTimes> {
  readonly type = 'ATTENDANCE_CORRECTION' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalService,
    private readonly attendance: AttendanceService,
    private readonly attachments: RequestAttachmentService,
    private readonly overtime: OvertimeService,
  ) {}

  onModuleInit() {
    this.approvals.register(this);
  }

  async create(actor: AuthUser, input: CreateCorrectionInput, file?: UploadedAttachment) {
    const employeeId = selfEmployeeId(actor);
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        joinDate: true,
        company: { select: { timezone: true } },
        workLocation: { select: { timezone: true } },
      },
    });
    if (!employee) notFound('Karyawan');
    const timeZone = employee.workLocation?.timezone ?? employee.company.timezone;
    const now = new Date();
    const today = zonedDate(now, timeZone);
    if (input.workDate > today) {
      throw new BadRequestException({
        message: 'Koreksi hanya untuk hari ini atau tanggal lampau',
        code: 'FUTURE_DATE',
      });
    }
    if (
      input.workDate < addDays(today, -CORRECTION_BACKDATE_MAX_DAYS) ||
      input.workDate < dateKey(employee.joinDate)
    ) {
      throw new BadRequestException({
        message: `Koreksi maksimal ${CORRECTION_BACKDATE_MAX_DAYS} hari ke belakang`,
        code: 'BACKDATE_LIMIT',
      });
    }
    if (file) this.attachments.validate(file);

    const attendance = await this.prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate: dateValue(input.workDate) } },
      select: { id: true, checkInAt: true, checkOutAt: true },
    });
    const checkIn = input.checkIn
      ? zonedTimeToUtc(input.workDate, clockMinutes(input.checkIn), timeZone)
      : null;
    const checkOut = input.checkOut
      ? zonedTimeToUtc(
          input.checkOutNextDay ? addDays(input.workDate, 1) : input.workDate,
          clockMinutes(input.checkOut),
          timeZone,
        )
      : null;
    const effectiveIn = checkIn ?? attendance?.checkInAt ?? null;
    if (!effectiveIn) {
      throw new BadRequestException({
        message: 'Tidak ada check-in pada tanggal ini; isi juga jam masuk',
        code: 'CHECK_IN_REQUIRED',
      });
    }
    const effectiveOut = checkOut ?? attendance?.checkOutAt ?? null;
    if (effectiveOut && effectiveOut <= effectiveIn) {
      throw new BadRequestException({
        message: 'Jam pulang harus setelah jam masuk',
        code: 'INVALID_TIME_RANGE',
      });
    }
    if ((checkIn && checkIn > now) || (checkOut && checkOut > now)) {
      throw new BadRequestException({
        message: 'Jam koreksi tidak boleh di masa depan',
        code: 'FUTURE_TIME',
      });
    }
    const pending = await this.prisma.attendanceCorrection.findFirst({
      where: { employeeId, workDate: dateValue(input.workDate), status: 'PENDING' },
      select: { id: true },
    });
    if (pending) {
      throw new ConflictException({
        message: 'Masih ada koreksi yang menunggu persetujuan untuk tanggal ini',
        code: 'CORRECTION_PENDING',
      });
    }

    const steps = await this.approvals.plan(employee.companyId, employeeId, this.type);
    const id = uuidv7();
    const attachmentKey = file
      ? await this.attachments.store(employee.companyId, 'correction', id, file)
      : null;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.attendanceCorrection.create({
          data: {
            id,
            employeeId,
            attendanceId: attendance?.id ?? null,
            workDate: dateValue(input.workDate),
            requestedCheckIn: checkIn,
            requestedCheckOut: checkOut,
            reason: input.reason,
            attachmentKey,
          },
        });
        await this.approvals.start(
          tx,
          { type: this.type, requestId: id, companyId: employee.companyId, employeeId },
          steps,
        );
      });
    } catch (error) {
      await this.attachments.remove(attachmentKey);
      throw error;
    }
    this.approvals.announce(this.type, id);
    return this.detail(actor, id);
  }

  // ------------------------------------------------------------------ baca

  private async toDtos(records: CorrectionRecord[]) {
    const history = await this.approvals.history(
      this.type,
      records.map((r) => r.id),
    );
    return records.map((r) => {
      const tz = timeZoneOf(r);
      const clock = (d: Date | null) => (d ? formatTimeOfDay(zonedDateTime(d, tz).minute) : null);
      return {
        id: r.id,
        kind: 'ATTENDANCE_CORRECTION' as const,
        employee: {
          id: r.employee.id,
          fullName: r.employee.fullName,
          employeeNo: r.employee.employeeNo,
        },
        workDate: dateKey(r.workDate),
        requestedCheckIn: r.requestedCheckIn,
        requestedCheckOut: r.requestedCheckOut,
        requestedCheckInTime: clock(r.requestedCheckIn),
        requestedCheckOutTime: clock(r.requestedCheckOut),
        currentCheckIn: r.attendance?.checkInAt ?? null,
        currentCheckOut: r.attendance?.checkOutAt ?? null,
        currentStatus: r.attendance?.status ?? null,
        reason: r.reason,
        hasAttachment: !!r.attachmentKey,
        status: r.status,
        decidedAt: r.decidedAt,
        cancelledAt: r.cancelledAt,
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

  private async page(base: Prisma.AttendanceCorrectionWhereInput, query: ListMyRequestsQuery) {
    const where: Prisma.AttendanceCorrectionWhereInput = {
      AND: [
        base,
        query.status ? { status: query.status } : {},
        query.year ? { workDate: yearRange(query.year) } : {},
      ],
    };
    const [total, records] = await Promise.all([
      this.prisma.attendanceCorrection.count({ where }),
      this.prisma.attendanceCorrection.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: CORRECTION_SELECT,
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
    const record = await this.prisma.attendanceCorrection.findFirst({
      where: { id, ...(actor.companyId ? { employee: { companyId: actor.companyId } } : {}) },
      select: CORRECTION_SELECT,
    });
    if (!record) notFound('Pengajuan koreksi');
    await assertRequestAccess(this.prisma, actor, this.type, id, record.employeeId);
    return record;
  }

  async detail(actor: AuthUser, id: string) {
    const record = await this.findAccessible(actor, id);
    const [dto] = await this.toDtos([record]);
    return {
      ...dto!,
      attachmentUrl: await this.attachments.url(
        record.attachmentKey,
        `lampiran-koreksi-${dateKey(record.workDate)}`,
      ),
    };
  }

  /** Koreksi hanya bisa dibatalkan selama masih menunggu (setelah diterapkan: koreksi baru). */
  async cancel(actor: AuthUser, id: string) {
    const record = await this.findAccessible(actor, id);
    if (record.employeeId !== actor.employeeId && !canAdminister(actor)) {
      throw new ForbiddenException({
        message: 'Hanya pemohon atau HR yang dapat membatalkan pengajuan',
        code: 'CANCEL_FORBIDDEN',
      });
    }
    if (record.status !== 'PENDING') {
      throw new ConflictException({
        message: 'Hanya koreksi yang masih menunggu yang dapat dibatalkan',
        code: 'NOT_CANCELLABLE',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.attendanceCorrection.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Status pengajuan berubah; muat ulang halaman',
          code: 'STATUS_CHANGED',
        });
      }
      await this.approvals.cancel(tx, this.type, id);
    });
    return this.detail(actor, id);
  }

  // ------------------------------------------------------------------ handler persetujuan

  async prepare(requestId: string): Promise<PreparedTimes> {
    const record = await this.prisma.attendanceCorrection.findUniqueOrThrow({
      where: { id: requestId },
      select: CORRECTION_SELECT,
    });
    // Jam terkini diambil saat persetujuan (bisa berubah sejak pengajuan dibuat).
    const current = await this.prisma.attendance.findUnique({
      where: {
        employeeId_workDate: { employeeId: record.employeeId, workDate: record.workDate },
      },
      select: { checkInAt: true, checkOutAt: true },
    });
    const checkInAt = record.requestedCheckIn ?? current?.checkInAt ?? null;
    const checkOutAt = record.requestedCheckOut ?? current?.checkOutAt ?? null;
    if (!checkInAt || (checkOutAt && checkOutAt <= checkInAt)) {
      throw new ConflictException({
        message: 'Jam koreksi tidak lagi valid terhadap absensi saat ini',
        code: 'CORRECTION_INVALID',
      });
    }
    return this.attendance.prepareTimes({
      employeeId: record.employeeId,
      workDate: dateKey(record.workDate),
      checkInAt,
      checkOutAt,
      note: `Koreksi disetujui: ${record.reason}`.slice(0, 500),
      logTypes: [
        ...(record.requestedCheckIn ? (['IN'] as const) : []),
        ...(record.requestedCheckOut ? (['OUT'] as const) : []),
      ],
    });
  }

  async onApproved(
    tx: TransactionClient,
    requestId: string,
    actor: AuthUser,
    prepared: PreparedTimes,
  ) {
    const updated = await tx.attendanceCorrection.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: { status: 'APPROVED', decidedAt: new Date() },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        message: 'Pengajuan sudah dibatalkan atau diputuskan',
        code: 'STATUS_CHANGED',
      });
    }
    const attendance = await this.attendance.writeTimes(tx, prepared, actor);
    await tx.attendanceCorrection.update({
      where: { id: requestId },
      data: { attendanceId: attendance.id },
    });
  }

  async onRejected(tx: TransactionClient, requestId: string) {
    const updated = await tx.attendanceCorrection.updateMany({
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

  async afterCommit(_requestId: string, outcome: DecisionOutcome, prepared?: PreparedTimes) {
    if (outcome !== 'APPROVED' || !prepared) return;
    this.attendance.publishTimes(prepared, prepared.data.status);
    await this.overtime.refreshFor(prepared.ctx.id, prepared.workDate);
  }

  async summarize(requestIds: string[]) {
    const records = await this.prisma.attendanceCorrection.findMany({
      where: { id: { in: requestIds }, status: 'PENDING' },
      select: CORRECTION_SELECT,
    });
    return new Map<string, ApprovalSubject>(
      records.map((r) => {
        const tz = timeZoneOf(r);
        const clock = (d: Date | null | undefined) =>
          d ? formatTimeOfDay(zonedDateTime(d, tz).minute) : '—';
        const parts = [
          r.requestedCheckIn ? `masuk ${clock(r.requestedCheckIn)}` : null,
          r.requestedCheckOut ? `pulang ${clock(r.requestedCheckOut)}` : null,
        ].filter(Boolean);
        return [
          r.id,
          {
            employee: {
              id: r.employee.id,
              fullName: r.employee.fullName,
              employeeNo: r.employee.employeeNo,
            },
            title: `Koreksi absensi ${dateKey(r.workDate)}`,
            detail: `Menjadi ${parts.join(', ')} (tercatat: ${clock(r.attendance?.checkInAt)}–${clock(r.attendance?.checkOutAt)})`,
            submittedAt: r.createdAt,
            data: {
              workDate: dateKey(r.workDate),
              requestedCheckInTime: r.requestedCheckIn ? clock(r.requestedCheckIn) : null,
              requestedCheckOutTime: r.requestedCheckOut ? clock(r.requestedCheckOut) : null,
              currentCheckIn: r.attendance?.checkInAt ?? null,
              currentCheckOut: r.attendance?.checkOutAt ?? null,
              reason: r.reason,
              hasAttachment: !!r.attachmentKey,
            },
          },
        ];
      }),
    );
  }
}
