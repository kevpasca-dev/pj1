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
  type CreateLeaveRequestInput,
  LEAVE_BACKDATE_MAX_DAYS,
  type LeavePreviewQuery,
  type ListMyRequestsQuery,
  type ListRequestsQuery,
  zonedDate,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadAssignments, loadHolidays } from '../scheduling/schedule-data.js';
import { type ApprovalHandler, ApprovalService, type ApprovalSubject } from './approval.service.js';
import { RequestAttachmentService, type UploadedAttachment } from './attachments.js';
import { LeaveBalanceService } from './leave-balance.service.js';
import { LEAVE_TYPE_SELECT, type LeaveTypeRecord, leaveTypeDto } from './leave-types.service.js';
import {
  assertRequestAccess,
  canAdminister,
  notFound,
  requestScopeWhere,
  selfEmployeeId,
  yearRange,
} from './request-access.js';
import { computeLeaveDays } from './request-core.js';

const LEAVE_REQUEST_SELECT = {
  id: true,
  employeeId: true,
  startDate: true,
  endDate: true,
  halfDay: true,
  totalDays: true,
  reason: true,
  attachmentKey: true,
  status: true,
  decidedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  leaveType: { select: LEAVE_TYPE_SELECT },
  employee: {
    select: { id: true, fullName: true, employeeNo: true, companyId: true },
  },
} satisfies Prisma.LeaveRequestSelect;

type LeaveRequestRecord = Prisma.LeaveRequestGetPayload<{ select: typeof LEAVE_REQUEST_SELECT }>;

interface LeavePrepared {
  dates: string[];
  today: string;
  available: number | null;
}

/**
 * Pengajuan cuti/izin/sakit (T-07.03–05):
 * - Hari efektif mengikuti jadwal karyawan & hari libur perusahaan.
 * - Saldo dicek saat pengajuan dan ulang saat persetujuan akhir (kecuali `allowNegative`).
 * - Disetujui → baris absensi CUTI/IZIN/SAKIT untuk tanggal yang sudah lewat/hari ini;
 *   tanggal mendatang diisi job tutup hari (`closeDays`).
 * - Dibatalkan setelah disetujui → saldo kembali, baris absensi cuti dilepas.
 */
@Injectable()
export class LeaveRequestsService implements OnModuleInit, ApprovalHandler<LeavePrepared> {
  readonly type = 'LEAVE' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalService,
    private readonly balances: LeaveBalanceService,
    private readonly attachments: RequestAttachmentService,
  ) {}

  onModuleInit() {
    this.approvals.register(this);
  }

  // ------------------------------------------------------------------ bantu

  private async employeeContext(employeeId: string) {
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
    return { ...employee, timeZone, today: zonedDate(new Date(), timeZone) };
  }

  private async leaveType(companyId: string, id: string): Promise<LeaveTypeRecord> {
    const type = await this.prisma.leaveType.findFirst({
      where: { id, companyId },
      select: LEAVE_TYPE_SELECT,
    });
    if (!type) notFound('Jenis cuti');
    return type;
  }

  /** Hari kerja efektif karyawan pada rentang tanggal. */
  async workingDays(
    employee: { id: string; companyId: string },
    startDate: string,
    endDate: string,
    halfDay: boolean,
  ) {
    const [assignments, holidays] = await Promise.all([
      loadAssignments(this.prisma, [employee.id], startDate, endDate),
      loadHolidays(this.prisma, [employee.companyId], startDate, endDate),
    ]);
    const prefix = `${employee.companyId}|`;
    return computeLeaveDays({
      startDate,
      endDate,
      halfDay,
      assignments: assignments.get(employee.id) ?? [],
      holidays: new Set([...holidays.keys()].map((k) => k.slice(prefix.length))),
    });
  }

  // ------------------------------------------------------------------ pengajuan

  async preview(actor: AuthUser, query: LeavePreviewQuery) {
    const employee = await this.employeeContext(selfEmployeeId(actor));
    const type = await this.leaveType(employee.companyId, query.leaveTypeId);
    const days = await this.workingDays(employee, query.startDate, query.endDate, query.halfDay);
    const available = await this.balances.available(
      employee.id,
      type,
      Number(query.startDate.slice(0, 4)),
    );
    return {
      ...days,
      available,
      sufficient: available === null || type.allowNegative || available >= days.totalDays,
      requiresAttachment: type.requiresAttachment,
    };
  }

  async create(actor: AuthUser, input: CreateLeaveRequestInput, file?: UploadedAttachment) {
    const employee = await this.employeeContext(selfEmployeeId(actor));
    const type = await this.leaveType(employee.companyId, input.leaveTypeId);
    if (input.startDate < addDays(employee.today, -LEAVE_BACKDATE_MAX_DAYS)) {
      throw new BadRequestException({
        message: `Pengajuan untuk tanggal lampau maksimal ${LEAVE_BACKDATE_MAX_DAYS} hari ke belakang`,
        code: 'BACKDATE_LIMIT',
      });
    }
    if (input.startDate < dateKey(employee.joinDate)) {
      throw new BadRequestException({
        message: 'Tanggal cuti sebelum tanggal bergabung',
        code: 'BEFORE_JOIN_DATE',
      });
    }
    if (type.requiresAttachment && !file) {
      throw new BadRequestException({
        message: `${type.name} wajib melampirkan dokumen pendukung`,
        code: 'ATTACHMENT_REQUIRED',
      });
    }
    if (file) this.attachments.validate(file);

    const days = await this.workingDays(employee, input.startDate, input.endDate, input.halfDay);
    if (days.totalDays === 0) {
      throw new BadRequestException({
        message: 'Rentang tanggal tidak mengandung hari kerja',
        code: 'NO_WORKING_DAYS',
      });
    }
    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: dateValue(input.endDate) },
        endDate: { gte: dateValue(input.startDate) },
      },
      select: { startDate: true, endDate: true },
    });
    if (overlap) {
      throw new ConflictException({
        message: `Sudah ada pengajuan cuti ${dateKey(overlap.startDate)} s.d. ${dateKey(overlap.endDate)} yang beririsan`,
        code: 'LEAVE_OVERLAP',
      });
    }
    const year = Number(input.startDate.slice(0, 4));
    const available = await this.balances.available(employee.id, type, year);
    if (available !== null && !type.allowNegative && available < days.totalDays) {
      throw new BadRequestException({
        message: `Saldo ${type.name} tidak cukup: sisa ${available} hari, diajukan ${days.totalDays} hari`,
        code: 'INSUFFICIENT_BALANCE',
      });
    }

    const steps = await this.approvals.plan(employee.companyId, employee.id, 'LEAVE');
    const id = uuidv7();
    const attachmentKey = file
      ? await this.attachments.store(employee.companyId, 'leave', id, file)
      : null;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.leaveRequest.create({
          data: {
            id,
            employeeId: employee.id,
            leaveTypeId: type.id,
            startDate: dateValue(input.startDate),
            endDate: dateValue(input.endDate),
            halfDay: input.halfDay,
            totalDays: days.totalDays,
            reason: input.reason,
            attachmentKey,
          },
        });
        await this.approvals.start(
          tx,
          { type: 'LEAVE', requestId: id, companyId: employee.companyId, employeeId: employee.id },
          steps,
        );
      });
    } catch (error) {
      await this.attachments.remove(attachmentKey);
      throw error;
    }
    this.approvals.announce('LEAVE', id);
    return this.detail(actor, id);
  }

  // ------------------------------------------------------------------ baca

  private async toDtos(records: LeaveRequestRecord[]) {
    const history = await this.approvals.history(
      'LEAVE',
      records.map((r) => r.id),
    );
    return records.map((r) => ({
      id: r.id,
      kind: 'LEAVE' as const,
      employee: {
        id: r.employee.id,
        fullName: r.employee.fullName,
        employeeNo: r.employee.employeeNo,
      },
      leaveType: leaveTypeDto(r.leaveType),
      startDate: dateKey(r.startDate),
      endDate: dateKey(r.endDate),
      halfDay: r.halfDay,
      totalDays: Number(r.totalDays),
      reason: r.reason,
      hasAttachment: !!r.attachmentKey,
      status: r.status,
      decidedAt: r.decidedAt,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      createdAt: r.createdAt,
      approvals: history.get(r.id) ?? [],
    }));
  }

  async listMine(actor: AuthUser, query: ListMyRequestsQuery) {
    return this.page({ employeeId: selfEmployeeId(actor) }, query);
  }

  async list(actor: AuthUser, query: ListRequestsQuery) {
    return this.page(
      {
        AND: [
          requestScopeWhere(actor),
          actor.companyId
            ? { employee: { companyId: actor.companyId } }
            : query.companyId
              ? { employee: { companyId: query.companyId } }
              : {},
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

  private async page(base: Prisma.LeaveRequestWhereInput, query: ListMyRequestsQuery) {
    const where: Prisma.LeaveRequestWhereInput = {
      AND: [
        base,
        query.status ? { status: query.status } : {},
        query.year ? { startDate: yearRange(query.year) } : {},
      ],
    };
    const [total, records] = await Promise.all([
      this.prisma.leaveRequest.count({ where }),
      this.prisma.leaveRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: LEAVE_REQUEST_SELECT,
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
    const record = await this.prisma.leaveRequest.findFirst({
      where: { id, ...(actor.companyId ? { employee: { companyId: actor.companyId } } : {}) },
      select: LEAVE_REQUEST_SELECT,
    });
    if (!record) notFound('Pengajuan cuti');
    await assertRequestAccess(this.prisma, actor, 'LEAVE', id, record.employeeId);
    return record;
  }

  async detail(actor: AuthUser, id: string) {
    const record = await this.findAccessible(actor, id);
    const [dto] = await this.toDtos([record]);
    return {
      ...dto!,
      attachmentUrl: await this.attachments.url(
        record.attachmentKey,
        `lampiran-cuti-${dateKey(record.startDate)}`,
      ),
    };
  }

  // ------------------------------------------------------------------ batal (T-07.04)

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
    const { today } = await this.employeeContext(record.employeeId);
    const startDate = dateKey(record.startDate);
    if (record.status === 'APPROVED' && !admin && startDate <= today) {
      throw new ConflictException({
        message: 'Cuti yang sudah berjalan hanya dapat dibatalkan oleh HR',
        code: 'LEAVE_ALREADY_STARTED',
      });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.leaveRequest.updateMany({
        where: { id, status: record.status },
        data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          message: 'Status pengajuan berubah; muat ulang halaman',
          code: 'STATUS_CHANGED',
        });
      }
      await this.approvals.cancel(tx, 'LEAVE', id);
      if (record.status !== 'APPROVED') return;
      if (record.leaveType.annualQuota !== null) {
        await tx.leaveBalance.updateMany({
          where: {
            employeeId: record.employeeId,
            leaveTypeId: record.leaveType.id,
            year: record.startDate.getUTCFullYear(),
          },
          data: { used: { decrement: Number(record.totalDays) } },
        });
      }
      await this.releaseAttendance(tx, id, today);
    });
    return this.detail(actor, id);
  }

  /** Lepas baris absensi milik cuti yang dibatalkan. */
  private async releaseAttendance(tx: TransactionClient, leaveRequestId: string, today: string) {
    const rows = await tx.attendance.findMany({
      where: { leaveRequestId },
      select: { id: true, workDate: true, checkInAt: true },
    });
    const withCheckIn = rows.filter((r) => r.checkInAt).map((r) => r.id);
    const futureEmpty = rows.filter((r) => !r.checkInAt && dateKey(r.workDate) >= today);
    const pastEmpty = rows.filter((r) => !r.checkInAt && dateKey(r.workDate) < today);
    if (withCheckIn.length) {
      await tx.attendance.updateMany({
        where: { id: { in: withCheckIn } },
        data: { leaveRequestId: null },
      });
    }
    if (futureEmpty.length) {
      await tx.attendance.deleteMany({ where: { id: { in: futureEmpty.map((r) => r.id) } } });
    }
    if (pastEmpty.length) {
      await tx.attendance.updateMany({
        where: { id: { in: pastEmpty.map((r) => r.id) } },
        data: { status: 'ABSENT', leaveRequestId: null, note: 'Cuti dibatalkan' },
      });
    }
  }

  // ------------------------------------------------------------------ handler persetujuan

  async prepare(requestId: string): Promise<LeavePrepared> {
    const record = await this.prisma.leaveRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: LEAVE_REQUEST_SELECT,
    });
    const employee = await this.employeeContext(record.employeeId);
    const days = await this.workingDays(
      employee,
      dateKey(record.startDate),
      dateKey(record.endDate),
      record.halfDay,
    );
    const available = await this.balances.available(
      record.employeeId,
      record.leaveType,
      record.startDate.getUTCFullYear(),
      requestId,
    );
    return { dates: days.dates, today: employee.today, available };
  }

  async onApproved(
    tx: TransactionClient,
    requestId: string,
    _actor: AuthUser,
    prepared: LeavePrepared,
  ) {
    const record = await tx.leaveRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: LEAVE_REQUEST_SELECT,
    });
    const total = Number(record.totalDays);
    if (
      prepared.available !== null &&
      !record.leaveType.allowNegative &&
      prepared.available < total
    ) {
      throw new ConflictException({
        message: `Saldo ${record.leaveType.name} pemohon tidak cukup lagi (sisa ${prepared.available} hari)`,
        code: 'INSUFFICIENT_BALANCE',
      });
    }
    const updated = await tx.leaveRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: { status: 'APPROVED', decidedAt: new Date() },
    });
    if (updated.count === 0) {
      throw new ConflictException({
        message: 'Pengajuan sudah dibatalkan atau diputuskan',
        code: 'STATUS_CHANGED',
      });
    }
    if (record.leaveType.annualQuota !== null) {
      await tx.leaveBalance.updateMany({
        where: {
          employeeId: record.employeeId,
          leaveTypeId: record.leaveType.id,
          year: record.startDate.getUTCFullYear(),
        },
        data: { used: { increment: total } },
      });
    }
    // T-07.05: tanggal yang sudah lewat/hari ini langsung ditandai; sisanya oleh closeDays.
    const dates = record.halfDay ? [] : prepared.dates.filter((d) => d <= prepared.today);
    if (!dates.length) return;
    const status = record.leaveType.attendanceStatus;
    const note = `${record.leaveType.name} (pengajuan disetujui)`;
    const existing = await tx.attendance.findMany({
      where: { employeeId: record.employeeId, workDate: { in: dates.map(dateValue) } },
      select: { id: true, workDate: true, checkInAt: true },
    });
    const replace = existing.filter((e) => !e.checkInAt).map((e) => e.id);
    if (replace.length) {
      await tx.attendance.updateMany({
        where: { id: { in: replace } },
        data: {
          status,
          leaveRequestId: requestId,
          note,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          workMinutes: 0,
          overtimeMinutes: 0,
        },
      });
    }
    const taken = new Set(existing.map((e) => dateKey(e.workDate)));
    const fresh = dates.filter((d) => !taken.has(d));
    if (fresh.length) {
      await tx.attendance.createMany({
        data: fresh.map((d) => ({
          id: uuidv7(),
          employeeId: record.employeeId,
          workDate: dateValue(d),
          status,
          leaveRequestId: requestId,
          note,
        })),
        skipDuplicates: true,
      });
    }
  }

  async onRejected(tx: TransactionClient, requestId: string) {
    const updated = await tx.leaveRequest.updateMany({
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
    const records = await this.prisma.leaveRequest.findMany({
      where: { id: { in: requestIds }, status: 'PENDING' },
      select: LEAVE_REQUEST_SELECT,
    });
    return new Map<string, ApprovalSubject>(
      records.map((r) => {
        const total = Number(r.totalDays);
        const start = dateKey(r.startDate);
        const end = dateKey(r.endDate);
        return [
          r.id,
          {
            employee: {
              id: r.employee.id,
              fullName: r.employee.fullName,
              employeeNo: r.employee.employeeNo,
            },
            title: `${r.leaveType.name} · ${total.toLocaleString('id-ID')} hari`,
            detail: start === end ? start : `${start} s.d. ${end}`,
            submittedAt: r.createdAt,
            data: {
              leaveTypeName: r.leaveType.name,
              startDate: start,
              endDate: end,
              halfDay: r.halfDay,
              totalDays: total,
              reason: r.reason,
              hasAttachment: !!r.attachmentKey,
            },
          },
        ];
      }),
    );
  }
}
