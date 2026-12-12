import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import {
  addDays,
  type AttendanceReviewQuery,
  type DailyAttendanceQuery,
  type MyAttendanceQuery,
  zonedDate,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  EMPLOYEE_READ_RULE,
  employeeScopeWhere,
  resolveEmployeeScope,
} from '../auth/scope/employee-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { StorageService } from '../common/storage/storage.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { shiftForDate } from '../scheduling/schedule-core.js';
import { loadAssignments, loadHolidays } from '../scheduling/schedule-data.js';
import { ATTENDANCE_REVIEW_RULE } from './attendance.service.js';

const LOG_LIST_SELECT = {
  id: true,
  employeeId: true,
  type: true,
  method: true,
  result: true,
  occurredAt: true,
  workDate: true,
  rejectReason: true,
  flags: true,
  faceScore: true,
  livenessScore: true,
  distanceM: true,
  accuracyM: true,
  note: true,
  photoKey: true,
  workLocation: { select: { id: true, name: true } },
} satisfies Prisma.AttendanceLogSelect;

const monthRange = (month: string) => {
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${month}-${String(last).padStart(2, '0')}` };
};

/** Bacaan absensi: riwayat karyawan, detail log, monitor harian, antrean review. */
@Injectable()
export class AttendanceQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private async targetEmployee(actor: AuthUser, employeeId: string | undefined) {
    const id = employeeId ?? actor.employeeId;
    if (!id) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    if (id !== actor.employeeId) {
      await assertEmployeeInScope(this.prisma, resolveEmployeeScope(actor, EMPLOYEE_READ_RULE), id);
    }
    const employee = await this.prisma.employee.findFirst({
      where: { id, deletedAt: undefined },
      select: {
        id: true,
        fullName: true,
        employeeNo: true,
        companyId: true,
        company: { select: { timezone: true } },
        workLocation: { select: { timezone: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException({
        message: 'Karyawan tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    return { ...employee, timeZone: employee.workLocation?.timezone ?? employee.company.timezone };
  }

  /** Riwayat bulanan (T-06.14): kalender per tanggal + ringkasan + daftar log. */
  async history(actor: AuthUser, query: MyAttendanceQuery) {
    const employee = await this.targetEmployee(actor, query.employeeId);
    const month = query.month ?? zonedDate(new Date(), employee.timeZone).slice(0, 7);
    const { from, to } = monthRange(month);
    const [attendances, assignments, holidays, logs] = await Promise.all([
      this.prisma.attendance.findMany({
        where: { employeeId: employee.id, workDate: { gte: dateValue(from), lte: dateValue(to) } },
        select: {
          id: true,
          workDate: true,
          status: true,
          checkInAt: true,
          checkOutAt: true,
          lateMinutes: true,
          earlyLeaveMinutes: true,
          workMinutes: true,
          source: true,
          isRemote: true,
          note: true,
        },
      }),
      loadAssignments(this.prisma, [employee.id], from, to),
      loadHolidays(this.prisma, [employee.companyId], from, to),
      this.prisma.attendanceLog.findMany({
        where: {
          employeeId: employee.id,
          OR: [
            { workDate: { gte: dateValue(from), lte: dateValue(to) } },
            { workDate: null, occurredAt: { gte: dateValue(from), lt: dateValue(addDays(to, 1)) } },
          ],
        },
        orderBy: { occurredAt: 'desc' },
        take: 200,
        select: LOG_LIST_SELECT,
      }),
    ]);
    const byDate = new Map(attendances.map((a) => [dateKey(a.workDate), a]));
    const employeeAssignments = assignments.get(employee.id) ?? [];
    const today = zonedDate(new Date(), employee.timeZone);
    const days = [];
    const summary: Record<string, number> = {};
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const a = byDate.get(date);
      const shift = shiftForDate(employeeAssignments, date).shift;
      const holiday = holidays.get(`${employee.companyId}|${date}`) ?? null;
      if (a) summary[a.status] = (summary[a.status] ?? 0) + 1;
      days.push({
        date,
        isFuture: date > today,
        shift: shift
          ? {
              code: shift.code,
              name: shift.name,
              startMinute: shift.startMinute,
              endMinute: shift.endMinute,
              color: shift.color,
            }
          : null,
        holiday,
        attendance: a
          ? {
              id: a.id,
              status: a.status,
              checkInAt: a.checkInAt?.toISOString() ?? null,
              checkOutAt: a.checkOutAt?.toISOString() ?? null,
              lateMinutes: a.lateMinutes,
              earlyLeaveMinutes: a.earlyLeaveMinutes,
              workMinutes: a.workMinutes,
              source: a.source,
              isRemote: a.isRemote,
              note: a.note,
            }
          : null,
        pendingReview: logs.some(
          (l) => l.result === 'PENDING_REVIEW' && l.workDate && dateKey(l.workDate) === date,
        ),
      });
    }
    return {
      employee: { id: employee.id, fullName: employee.fullName, employeeNo: employee.employeeNo },
      month,
      timeZone: employee.timeZone,
      days,
      summary: {
        byStatus: summary,
        lateMinutes: attendances.reduce((n, a) => n + a.lateMinutes, 0),
        workMinutes: attendances.reduce((n, a) => n + a.workMinutes, 0),
      },
      logs: logs.map((l) => this.logDto(l)),
    };
  }

  private logDto(l: Prisma.AttendanceLogGetPayload<{ select: typeof LOG_LIST_SELECT }>) {
    const { photoKey, ...rest } = l;
    return {
      ...rest,
      occurredAt: l.occurredAt.toISOString(),
      workDate: l.workDate ? dateKey(l.workDate) : null,
      hasPhoto: !!photoKey,
    };
  }

  /** Detail satu log + URL foto bukti sementara. */
  async logDetail(actor: AuthUser, id: string) {
    const log = await this.prisma.attendanceLog.findUnique({
      where: { id },
      select: {
        ...LOG_LIST_SELECT,
        latitude: true,
        longitude: true,
        ip: true,
        userAgent: true,
        reviewedAt: true,
        reviewedBy: { select: { id: true, email: true, employee: { select: { fullName: true } } } },
        device: { select: { id: true, name: true, isTrusted: true } },
        kioskUser: { select: { id: true, email: true } },
        employee: { select: { id: true, fullName: true, employeeNo: true, companyId: true } },
        attendance: { select: { id: true, status: true, checkInAt: true, checkOutAt: true } },
      },
    });
    const notFound = new NotFoundException({
      message: 'Log absensi tidak ditemukan',
      code: 'NOT_FOUND',
    });
    if (!log) throw notFound;
    if (log.employeeId !== actor.employeeId) {
      const scope = resolveEmployeeScope(actor, {
        company: [...EMPLOYEE_READ_RULE.company, 'attendance:review'],
        team: [...(EMPLOYEE_READ_RULE.team ?? []), 'attendance:review'],
      });
      if (log.employeeId) {
        await assertEmployeeInScope(this.prisma, scope, log.employeeId).catch(() => {
          throw notFound;
        });
      } else if (
        scope.kind !== 'ALL' &&
        !(
          scope.kind === 'COMPANY' &&
          (await this.kioskInCompany(log.kioskUser?.id, scope.companyId))
        )
      ) {
        // Percobaan kiosk tanpa karyawan dikenali: hanya HR perusahaan kiosk tsb.
        throw notFound;
      }
    }
    return {
      ...this.logDto(log),
      latitude: log.latitude === null ? null : Number(log.latitude),
      longitude: log.longitude === null ? null : Number(log.longitude),
      ip: log.ip,
      userAgent: log.userAgent,
      reviewedAt: log.reviewedAt?.toISOString() ?? null,
      reviewedBy: log.reviewedBy
        ? { id: log.reviewedBy.id, name: log.reviewedBy.employee?.fullName ?? log.reviewedBy.email }
        : null,
      device: log.device,
      kioskUser: log.kioskUser,
      employee: log.employee
        ? {
            id: log.employee.id,
            fullName: log.employee.fullName,
            employeeNo: log.employee.employeeNo,
          }
        : null,
      attendance: log.attendance,
      photoUrl: log.photoKey ? await this.storage.presignView('attendance', log.photoKey) : null,
    };
  }

  private async kioskInCompany(kioskUserId: string | undefined, companyId: string) {
    if (!kioskUserId) return false;
    const count = await this.prisma.user.count({
      where: { id: kioskUserId, kioskLocation: { companyId } },
    });
    return count > 0;
  }

  /** Monitor harian (T-06.15): karyawan dalam cakupan + absensi, jadwal & status tanggal tsb. */
  async daily(actor: AuthUser, query: DailyAttendanceQuery) {
    const scope = resolveEmployeeScope(actor, EMPLOYEE_READ_RULE);
    if (scope.kind === 'SELF' || scope.kind === 'NONE') {
      throw new BadRequestException({
        message: 'Gunakan riwayat absensi pribadi',
        code: 'FORBIDDEN',
      });
    }
    const companyId = scope.kind === 'ALL' ? query.companyId : scope.companyId;
    const company = companyId
      ? await this.prisma.company.findUnique({
          where: { id: companyId },
          select: { id: true, timezone: true },
        })
      : await this.prisma.company.findFirst({
          orderBy: { createdAt: 'asc' },
          select: { id: true, timezone: true },
        });
    if (!company)
      return { items: [], meta: { page: 1, pageSize: query.pageSize, total: 0, totalPages: 1 } };
    const date = query.date ?? zonedDate(new Date(), company.timezone);
    const day = dateValue(date);

    const base: Prisma.EmployeeWhereInput = {
      AND: [
        employeeScopeWhere(scope),
        { companyId: company.id, joinDate: { lte: day } },
        query.departmentId ? { departmentId: query.departmentId } : {},
        query.search
          ? {
              OR: [
                { fullName: { contains: query.search, mode: 'insensitive' } },
                { employeeNo: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const filters: Record<DailyAttendanceQuery['filter'], Prisma.EmployeeWhereInput> = {
      all: {},
      present: { attendances: { some: { workDate: day, checkInAt: { not: null } } } },
      late: { attendances: { some: { workDate: day, status: 'LATE' } } },
      absent: { attendances: { some: { workDate: day, status: 'ABSENT' } } },
      not_checked_in: { attendances: { none: { workDate: day, checkInAt: { not: null } } } },
      pending_review: { attendanceLogs: { some: { workDate: day, result: 'PENDING_REVIEW' } } },
    };
    const where: Prisma.EmployeeWhereInput = { AND: [base, filters[query.filter]] };

    const [total, employees, counts] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        orderBy: { fullName: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          fullName: true,
          employeeNo: true,
          department: { select: { id: true, name: true } },
          attendances: {
            where: { workDate: day },
            select: {
              id: true,
              status: true,
              checkInAt: true,
              checkOutAt: true,
              lateMinutes: true,
              earlyLeaveMinutes: true,
              workMinutes: true,
              source: true,
              isRemote: true,
            },
          },
          attendanceLogs: {
            where: {
              OR: [
                { workDate: day },
                { workDate: null, occurredAt: { gte: day, lt: dateValue(addDays(date, 1)) } },
              ],
            },
            orderBy: { occurredAt: 'desc' },
            take: 1,
            select: {
              id: true,
              type: true,
              method: true,
              result: true,
              rejectReason: true,
              occurredAt: true,
              flags: true,
            },
          },
        },
      }),
      Promise.all(
        (['all', 'present', 'late', 'absent', 'pending_review'] as const).map((f) =>
          this.prisma.employee.count({ where: { AND: [base, filters[f]] } }),
        ),
      ),
    ]);
    const ids = employees.map((e) => e.id);
    const [assignments, holidays] = await Promise.all([
      loadAssignments(this.prisma, ids, date, date),
      loadHolidays(this.prisma, [company.id], date, date),
    ]);
    const holiday = holidays.get(`${company.id}|${date}`) ?? null;
    const [all, present, late, absent, pendingReview] = counts;
    return {
      items: employees.map((e) => {
        const shift = shiftForDate(assignments.get(e.id) ?? [], date).shift;
        const a = e.attendances[0];
        const last = e.attendanceLogs[0];
        return {
          employee: {
            id: e.id,
            fullName: e.fullName,
            employeeNo: e.employeeNo,
            department: e.department,
          },
          shift: shift
            ? {
                code: shift.code,
                name: shift.name,
                startMinute: shift.startMinute,
                endMinute: shift.endMinute,
              }
            : null,
          attendance: a
            ? {
                ...a,
                checkInAt: a.checkInAt?.toISOString() ?? null,
                checkOutAt: a.checkOutAt?.toISOString() ?? null,
              }
            : null,
          lastLog: last ? { ...last, occurredAt: last.occurredAt.toISOString() } : null,
        };
      }),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        date,
        companyId: company.id,
        holiday,
        summary: {
          employees: all,
          present,
          late,
          absent,
          notCheckedIn: all! - present!,
          pendingReview,
        },
      },
    };
  }

  /** Antrean absen fallback yang menunggu review (T-06.10). */
  async reviews(actor: AuthUser, query: AttendanceReviewQuery) {
    const scope = resolveEmployeeScope(actor, ATTENDANCE_REVIEW_RULE);
    const employeeWhere: Prisma.EmployeeWhereInput = {
      AND: [
        employeeScopeWhere(scope),
        scope.kind === 'ALL' && query.companyId ? { companyId: query.companyId } : {},
        // Atasan tidak meninjau absennya sendiri.
        actor.employeeId ? { id: { not: actor.employeeId } } : {},
      ],
    };
    const where: Prisma.AttendanceLogWhereInput = {
      employee: employeeWhere,
      ...(query.status === 'PENDING_REVIEW'
        ? { result: 'PENDING_REVIEW' }
        : {
            OR: [
              { result: 'PENDING_REVIEW' },
              { reviewedById: { not: null }, method: { not: 'MANUAL' } },
            ],
          }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.attendanceLog.count({ where }),
      this.prisma.attendanceLog.findMany({
        where,
        orderBy: { occurredAt: query.status === 'PENDING_REVIEW' ? 'asc' : 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          ...LOG_LIST_SELECT,
          reviewedAt: true,
          employee: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
              department: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);
    return {
      items: await Promise.all(
        rows.map(async (r) => ({
          ...this.logDto(r),
          employee: r.employee,
          reviewedAt: r.reviewedAt?.toISOString() ?? null,
          photoUrl: r.photoKey ? await this.storage.presignView('attendance', r.photoKey) : null,
        })),
      ),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  /** ID karyawan dalam cakupan monitor (untuk menyaring siaran SSE tim). */
  async scopeEmployeeIds(actor: AuthUser): Promise<Set<string> | null> {
    const scope = resolveEmployeeScope(actor, EMPLOYEE_READ_RULE);
    if (scope.kind === 'ALL' || scope.kind === 'COMPANY') return null;
    const rows = await this.prisma.employee.findMany({
      where: employeeScopeWhere(scope),
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }
}
