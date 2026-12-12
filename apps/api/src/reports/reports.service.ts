import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import {
  ATTENDANCE_REJECT_MESSAGE,
  type AttendanceRejectReason,
  type DailyReportQuery,
  type DisciplineReportQuery,
  type EmployeeIncidentsQuery,
  FACE_REJECT_REASONS,
  type FaceRejectionReportQuery,
  type PeriodReportQuery,
  type ReportFilter,
  SPOOF_REJECT_REASONS,
  zonedDate,
  zonedTimeToUtc,
  addDays,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  type EmployeeScope,
  employeeScopeWhere,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type ShiftInfo, shiftForDate, shiftWindow } from '../scheduling/schedule-core.js';
import { loadAssignments, loadHolidays } from '../scheduling/schedule-data.js';
import {
  computeRecap,
  DAILY_STATE_LABEL,
  type DailyState,
  dailyState,
  datesBetween,
  type DayRecord,
  type RecapRow,
  sumRecaps,
} from './report-core.js';

/** Laporan: HR seluruh perusahaan, manager timnya (T-09.06). */
export const REPORT_RULE: ScopeRule = {
  company: ['attendance:read-all', 'employee:manage'],
  team: ['attendance:read-team'],
};

export interface ReportContext {
  companyId: string;
  companyName: string;
  timeZone: string;
  today: string;
  scope: EmployeeScope;
  employeeWhere: Prisma.EmployeeWhereInput;
}

const EMPLOYEE_SELECT = {
  id: true,
  fullName: true,
  employeeNo: true,
  joinDate: true,
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  workLocation: { select: { id: true, name: true, timezone: true } },
} as const;

export type ReportEmployee = {
  id: string;
  fullName: string;
  employeeNo: string;
  joinDate: Date;
  department: { id: string; name: string } | null;
  position: { id: string; name: string } | null;
  workLocation: { id: string; name: string; timezone: string | null } | null;
};

export const employeeRef = (e: ReportEmployee) => ({
  id: e.id,
  fullName: e.fullName,
  employeeNo: e.employeeNo,
  department: e.department?.name ?? null,
  position: e.position?.name ?? null,
  workLocation: e.workLocation?.name ?? null,
});

const FALSE_REJECT_REASONS = ['FACE_MISMATCH', 'FACE_NOT_RECOGNIZED', 'FACE_QUALITY'];

const paginate = <T>(rows: T[], page: number, pageSize: number) => ({
  items: rows.slice((page - 1) * pageSize, page * pageSize),
  meta: {
    page,
    pageSize,
    total: rows.length,
    totalPages: Math.max(1, Math.ceil(rows.length / pageSize)),
  },
});

export interface DailyRow {
  employee: ReturnType<typeof employeeRef>;
  shift: { code: string; name: string; startMinute: number; endMinute: number } | null;
  state: DailyState;
  stateLabel: string;
  status: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  workMinutes: number;
  source: string | null;
  isRemote: boolean;
  scheduledStart: string | null;
}

/**
 * Sumber data laporan & dasbor (T-09.06/09/10). Agregasi memakai kueri sempit berindeks
 * (`attendances(employee_id, work_date)` unik, `attendance_logs(employee_id, occurred_at)`),
 * lalu dihitung di memori per karyawan — jumlah baris dibatasi rentang maks. 92 hari.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------ konteks

  async context(
    actor: AuthUser,
    filter: ReportFilter,
    options: { scope?: EmployeeScope; now?: Date } = {},
  ): Promise<ReportContext> {
    const scope = options.scope ?? resolveEmployeeScope(actor, REPORT_RULE);
    if (scope.kind === 'SELF' || scope.kind === 'NONE') {
      throw new ForbiddenException({
        message: 'Laporan hanya untuk HR atau atasan',
        code: 'FORBIDDEN',
      });
    }
    let companyId: string | undefined = scope.kind === 'ALL' ? filter.companyId : scope.companyId;
    if (scope.kind !== 'ALL' && filter.companyId && filter.companyId !== companyId) {
      throw new ForbiddenException({
        message: 'Tidak dapat mengakses data perusahaan lain',
        code: 'OTHER_COMPANY',
      });
    }
    const company = companyId
      ? await this.prisma.company.findUnique({
          where: { id: companyId },
          select: { id: true, name: true, timezone: true },
        })
      : await this.prisma.company.findFirst({
          orderBy: { createdAt: 'asc' },
          select: { id: true, name: true, timezone: true },
        });
    if (!company) {
      throw new BadRequestException({
        message: 'Perusahaan tidak ditemukan',
        code: 'COMPANY_REQUIRED',
      });
    }
    companyId = company.id;
    const and: Prisma.EmployeeWhereInput[] = [employeeScopeWhere(scope), { companyId }];
    if (filter.departmentId) and.push({ departmentId: filter.departmentId });
    if (filter.workLocationId) and.push({ workLocationId: filter.workLocationId });
    if (filter.employeeId) and.push({ id: filter.employeeId });
    if (filter.search) {
      and.push({
        OR: [
          { fullName: { contains: filter.search, mode: 'insensitive' } },
          { employeeNo: { contains: filter.search, mode: 'insensitive' } },
        ],
      });
    }
    return {
      companyId,
      companyName: company.name,
      timeZone: company.timezone,
      today: zonedDate(options.now ?? new Date(), company.timezone),
      scope,
      employeeWhere: { AND: and },
    };
  }

  period(ctx: ReportContext, query: { month?: string; from?: string; to?: string }) {
    if (query.from && query.to) return { from: query.from, to: query.to };
    const month = query.month ?? ctx.today.slice(0, 7);
    const [y, m] = month.split('-').map(Number) as [number, number];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
  }

  async employees(ctx: ReportContext, until: string): Promise<ReportEmployee[]> {
    return this.prisma.employee.findMany({
      where: { AND: [ctx.employeeWhere, { joinDate: { lte: dateValue(until) } }] },
      orderBy: [{ fullName: 'asc' }, { employeeNo: 'asc' }],
      select: EMPLOYEE_SELECT,
    });
  }

  /** Jadwal, libur, absensi & lembur per karyawan dalam rentang. */
  async periodData(ctx: ReportContext, employees: ReportEmployee[], from: string, to: string) {
    const ids = employees.map((e) => e.id);
    const [assignments, holidays, attendances, overtime] = await Promise.all([
      loadAssignments(this.prisma, ids, from, to),
      loadHolidays(this.prisma, [ctx.companyId], from, to),
      ids.length
        ? this.prisma.attendance.findMany({
            where: {
              employeeId: { in: ids },
              workDate: { gte: dateValue(from), lte: dateValue(to) },
            },
            select: {
              employeeId: true,
              workDate: true,
              status: true,
              checkInAt: true,
              checkOutAt: true,
              lateMinutes: true,
              earlyLeaveMinutes: true,
              workMinutes: true,
              source: true,
              isRemote: true,
            },
          })
        : [],
      ids.length
        ? this.prisma.overtimeRequest.groupBy({
            by: ['employeeId'],
            where: {
              employeeId: { in: ids },
              status: 'APPROVED',
              workDate: { gte: dateValue(from), lte: dateValue(to) },
            },
            _sum: { minutes: true, verifiedMinutes: true },
          })
        : [],
    ]);
    const days = new Map<string, Map<string, DayRecord & (typeof attendances)[number]>>();
    for (const a of attendances) {
      const map = days.get(a.employeeId) ?? new Map();
      map.set(dateKey(a.workDate), {
        ...a,
        checkedIn: a.checkInAt !== null,
      });
      days.set(a.employeeId, map);
    }
    const overtimeOf = new Map(
      overtime.map((o) => [
        o.employeeId,
        { minutes: o._sum.minutes ?? 0, verifiedMinutes: o._sum.verifiedMinutes ?? 0 },
      ]),
    );
    const holidayOn = (date: string) => holidays.get(`${ctx.companyId}|${date}`) ?? null;
    const shiftOn = (employeeId: string, date: string): ShiftInfo | null =>
      shiftForDate(assignments.get(employeeId) ?? [], date).shift;
    return {
      days: (employeeId: string) => days.get(employeeId) ?? new Map(),
      overtime: (employeeId: string) => overtimeOf.get(employeeId),
      holidayOn,
      shiftOn,
      isWorkingDay: (employeeId: string) => (date: string) =>
        !!shiftOn(employeeId, date) && !holidayOn(date),
    };
  }

  async recaps(ctx: ReportContext, from: string, to: string) {
    const employees = await this.employees(ctx, to);
    const data = await this.periodData(ctx, employees, from, to);
    return employees.map((e) => ({
      employee: employeeRef(e),
      recap: computeRecap({
        from,
        to,
        today: ctx.today,
        joinDate: dateKey(e.joinDate),
        isWorkingDay: data.isWorkingDay(e.id),
        days: data.days(e.id),
        overtime: data.overtime(e.id),
      }),
    }));
  }

  // ------------------------------------------------------------------ harian

  async dailyRows(ctx: ReportContext, date: string, now = new Date()): Promise<DailyRow[]> {
    const employees = await this.employees(ctx, date);
    const data = await this.periodData(ctx, employees, date, date);
    const holiday = data.holidayOn(date);
    return employees.map((e) => {
      const tz = e.workLocation?.timezone ?? ctx.timeZone;
      const shift = data.shiftOn(e.id, date);
      const day = data.days(e.id).get(date);
      const window = shift ? shiftWindow(date, shift, tz) : null;
      const state = dailyState({
        day,
        working: !!shift && !holiday,
        started: !!window && now >= window.start,
        past: date < ctx.today,
      });
      return {
        employee: employeeRef(e),
        shift: shift
          ? {
              code: shift.code,
              name: shift.name,
              startMinute: shift.startMinute,
              endMinute: shift.endMinute,
            }
          : null,
        state,
        stateLabel: DAILY_STATE_LABEL[state],
        status: day?.status ?? null,
        checkInAt: day?.checkInAt?.toISOString() ?? null,
        checkOutAt: day?.checkOutAt?.toISOString() ?? null,
        lateMinutes: day?.lateMinutes ?? 0,
        earlyLeaveMinutes: day?.earlyLeaveMinutes ?? 0,
        workMinutes: day?.workMinutes ?? 0,
        source: day?.source ?? null,
        isRemote: day?.isRemote ?? false,
        scheduledStart: window?.start.toISOString() ?? null,
      };
    });
  }

  static summarizeDaily(rows: DailyRow[]) {
    const count = (states: DailyState[]) => rows.filter((r) => states.includes(r.state)).length;
    const scheduled = rows.filter((r) => r.shift !== null || r.state !== 'OFF').length;
    return {
      employees: rows.length,
      scheduled,
      present: count(['PRESENT', 'LATE', 'EARLY_LEAVE', 'FORGOT_CHECKOUT']),
      late: count(['LATE']),
      earlyLeave: count(['EARLY_LEAVE']),
      absent: count(['ABSENT']),
      excused: count(['EXCUSED']),
      notCheckedIn: count(['NOT_CHECKED_IN']),
      off: count(['OFF']),
    };
  }

  async daily(actor: AuthUser, query: DailyReportQuery) {
    const ctx = await this.context(actor, query);
    const date = query.date ?? ctx.today;
    const rows = await this.dailyRows(ctx, date);
    const match: Record<DailyReportQuery['status'], (r: DailyRow) => boolean> = {
      all: () => true,
      present: (r) => ['PRESENT', 'LATE', 'EARLY_LEAVE', 'FORGOT_CHECKOUT'].includes(r.state),
      late: (r) => r.state === 'LATE',
      early_leave: (r) => r.state === 'EARLY_LEAVE',
      absent: (r) => r.state === 'ABSENT',
      excused: (r) => r.state === 'EXCUSED',
      not_checked_in: (r) => r.state === 'NOT_CHECKED_IN',
    };
    const filtered = rows.filter(match[query.status]);
    const page = paginate(filtered, query.page, query.pageSize);
    return {
      items: page.items,
      meta: {
        ...page.meta,
        date,
        company: { id: ctx.companyId, name: ctx.companyName, timeZone: ctx.timeZone },
        holiday:
          (await loadHolidays(this.prisma, [ctx.companyId], date, date)).get(
            `${ctx.companyId}|${date}`,
          ) ?? null,
        summary: ReportsService.summarizeDaily(rows),
      },
    };
  }

  // ------------------------------------------------------------------ rekap periode

  async monthly(actor: AuthUser, query: PeriodReportQuery) {
    const ctx = await this.context(actor, query);
    const { from, to } = this.period(ctx, query);
    const rows = await this.recaps(ctx, from, to);
    const page = paginate(rows, query.page, query.pageSize);
    return {
      items: page.items,
      meta: {
        ...page.meta,
        from,
        to,
        company: { id: ctx.companyId, name: ctx.companyName, timeZone: ctx.timeZone },
        totals: sumRecaps(rows.map((r) => r.recap)),
      },
    };
  }

  // ------------------------------------------------------------------ disiplin (T-09.09)

  static disciplineSort: Record<DisciplineReportQuery['sort'], (r: RecapRow) => number> = {
    late: (r) => r.late * 1e6 + r.lateMinutes,
    late_minutes: (r) => r.lateMinutes,
    absent: (r) => r.absent * 1e6 + r.late,
    early_leave: (r) => r.earlyLeave * 1e6 + r.earlyLeaveMinutes,
  };

  async discipline(actor: AuthUser, query: DisciplineReportQuery) {
    const ctx = await this.context(actor, query);
    const { from, to } = this.period(ctx, query);
    const all = await this.recaps(ctx, from, to);
    const score = ReportsService.disciplineSort[query.sort];
    const rows = all
      .filter(
        ({ recap: r }) =>
          !query.onlyIssues ||
          r.late > 0 ||
          r.absent > 0 ||
          r.earlyLeave > 0 ||
          r.forgotCheckout > 0,
      )
      .map((row) => ({
        ...row,
        averageLateMinutes: row.recap.late ? Math.round(row.recap.lateMinutes / row.recap.late) : 0,
      }))
      .sort(
        (a, b) =>
          score(b.recap) - score(a.recap) || a.employee.fullName.localeCompare(b.employee.fullName),
      );
    const page = paginate(rows, query.page, query.pageSize);
    return {
      items: page.items,
      meta: {
        ...page.meta,
        from,
        to,
        company: { id: ctx.companyId, name: ctx.companyName, timeZone: ctx.timeZone },
        employeesInScope: all.length,
        totals: sumRecaps(all.map((r) => r.recap)),
      },
    };
  }

  /** Rincian hari bermasalah satu karyawan (untuk evaluasi). */
  async incidents(actor: AuthUser, employeeId: string, query: EmployeeIncidentsQuery) {
    const ctx = await this.context(actor, {});
    await assertEmployeeInScope(this.prisma, ctx.scope, employeeId);
    const { from, to } = this.period(ctx, query);
    const [employee] = await this.prisma.employee.findMany({
      where: { id: employeeId, companyId: ctx.companyId },
      select: EMPLOYEE_SELECT,
    });
    if (!employee) {
      throw new ForbiddenException({ message: 'Karyawan di luar cakupan', code: 'OUT_OF_SCOPE' });
    }
    const data = await this.periodData(ctx, [employee], from, to);
    const days = data.days(employee.id);
    const tz = employee.workLocation?.timezone ?? ctx.timeZone;
    const joinDate = dateKey(employee.joinDate);
    const items = datesBetween(from > joinDate ? from : joinDate, to)
      .map((date) => {
        const shift = data.shiftOn(employee.id, date);
        const day = days.get(date);
        const state = dailyState({
          day,
          working: !!shift && !data.holidayOn(date),
          started: true,
          past: date < ctx.today,
        });
        return {
          date,
          state,
          stateLabel: DAILY_STATE_LABEL[state],
          shift: shift ? { code: shift.code, name: shift.name } : null,
          scheduledStart: shift ? shiftWindow(date, shift, tz).start.toISOString() : null,
          checkInAt: day?.checkInAt?.toISOString() ?? null,
          checkOutAt: day?.checkOutAt?.toISOString() ?? null,
          lateMinutes: day?.lateMinutes ?? 0,
          earlyLeaveMinutes: day?.earlyLeaveMinutes ?? 0,
        };
      })
      .filter(
        (d) =>
          ['LATE', 'EARLY_LEAVE', 'ABSENT', 'FORGOT_CHECKOUT'].includes(d.state) &&
          d.date <= ctx.today,
      );
    return {
      employee: employeeRef(employee),
      from,
      to,
      recap: computeRecap({
        from,
        to,
        today: ctx.today,
        joinDate,
        isWorkingDay: data.isWorkingDay(employee.id),
        days,
        overtime: data.overtime(employee.id),
      }),
      items,
    };
  }

  // ------------------------------------------------------------------ penolakan wajah (T-09.10)

  faceRejectionWhere(
    ctx: ReportContext,
    query: FaceRejectionReportQuery,
    from: string,
    to: string,
  ) {
    const reasons: string[] =
      query.reason && (FACE_REJECT_REASONS as readonly string[]).includes(query.reason)
        ? [query.reason]
        : [...FACE_REJECT_REASONS];
    const range = {
      gte: zonedTimeToUtc(from, 0, ctx.timeZone),
      lt: zonedTimeToUtc(addDays(to, 1), 0, ctx.timeZone),
    };
    const employeeFilters = !!(query.departmentId || query.employeeId || query.search);
    const unknownAllowed =
      (ctx.scope.kind === 'COMPANY' || ctx.scope.kind === 'ALL') && !employeeFilters;
    const where: Prisma.AttendanceLogWhereInput = {
      result: 'REJECTED',
      rejectReason: { in: reasons },
      occurredAt: range,
      ...(query.workLocationId ? { workLocationId: query.workLocationId } : {}),
      OR: [
        { employee: ctx.employeeWhere },
        // Wajah tak dikenal di kiosk (tanpa karyawan): ikut perusahaan lokasi kiosk.
        ...(unknownAllowed
          ? [{ employeeId: null, workLocation: { companyId: ctx.companyId } }]
          : []),
      ],
    };
    return { where, range };
  }

  async faceRejections(actor: AuthUser, query: FaceRejectionReportQuery) {
    const ctx = await this.context(actor, query);
    const { from, to } = this.period(ctx, query);
    const { where, range } = this.faceRejectionWhere(ctx, query, from, to);
    const attemptsWhere: Prisma.AttendanceLogWhereInput = {
      method: { in: ['FACE', 'KIOSK'] },
      occurredAt: range,
      // Hanya percobaan yang sampai tahap wajah (bukan ditolak geofence/perangkat/dll.).
      OR: [{ result: { not: 'REJECTED' } }, { rejectReason: { in: [...FACE_REJECT_REASONS] } }],
      employee: ctx.employeeWhere,
      ...(query.workLocationId ? { workLocationId: query.workLocationId } : {}),
    };
    const [total, items, byReason, byMethod, timestamps, top, attempts, falseRejects] =
      await Promise.all([
        this.prisma.attendanceLog.count({ where }),
        this.prisma.attendanceLog.findMany({
          where,
          orderBy: { occurredAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          select: {
            id: true,
            occurredAt: true,
            type: true,
            method: true,
            rejectReason: true,
            faceScore: true,
            livenessScore: true,
            flags: true,
            ip: true,
            employee: { select: { id: true, fullName: true, employeeNo: true } },
            workLocation: { select: { name: true } },
          },
        }),
        this.prisma.attendanceLog.groupBy({ by: ['rejectReason'], where, _count: { _all: true } }),
        this.prisma.attendanceLog.groupBy({ by: ['method'], where, _count: { _all: true } }),
        this.prisma.attendanceLog.findMany({ where, select: { occurredAt: true }, take: 50_000 }),
        this.prisma.attendanceLog.groupBy({
          by: ['employeeId'],
          where: { AND: [where, { employeeId: { not: null } }] },
          _count: { _all: true },
          orderBy: { _count: { employeeId: 'desc' } },
          take: 10,
        }),
        this.prisma.attendanceLog.count({ where: attemptsWhere }),
        this.prisma.attendanceLog.count({
          where: {
            AND: [
              attemptsWhere,
              { result: 'REJECTED', rejectReason: { in: FALSE_REJECT_REASONS } },
            ],
          },
        }),
      ]);
    const names = new Map(
      (
        await this.prisma.employee.findMany({
          where: { id: { in: top.map((t) => t.employeeId!).filter(Boolean) } },
          select: { id: true, fullName: true, employeeNo: true },
        })
      ).map((e) => [e.id, e]),
    );
    const perDay = new Map<string, number>();
    for (const t of timestamps) {
      const key = zonedDate(t.occurredAt, ctx.timeZone);
      perDay.set(key, (perDay.get(key) ?? 0) + 1);
    }
    const reasonLabel = (reason: string | null) =>
      reason ? (ATTENDANCE_REJECT_MESSAGE[reason as AttendanceRejectReason] ?? reason) : '—';
    const spoof = byReason
      .filter((r) => (SPOOF_REJECT_REASONS as readonly string[]).includes(r.rejectReason ?? ''))
      .reduce((sum, r) => sum + r._count._all, 0);
    return {
      items: items.map((l) => ({
        ...l,
        occurredAt: l.occurredAt.toISOString(),
        reasonLabel: reasonLabel(l.rejectReason),
        workLocation: l.workLocation?.name ?? null,
      })),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        from,
        to,
        company: { id: ctx.companyId, name: ctx.companyName, timeZone: ctx.timeZone },
        summary: {
          rejected: total,
          spoofSuspected: spoof,
          faceAttempts: attempts,
          falseRejects,
          /** Perkiraan FRR: penolakan non-spoof karyawan dikenal ÷ semua percobaan wajah. */
          frr: attempts ? Math.round((falseRejects / attempts) * 10000) / 100 : null,
          byReason: byReason
            .map((r) => ({
              reason: r.rejectReason,
              label: reasonLabel(r.rejectReason),
              count: r._count._all,
            }))
            .sort((a, b) => b.count - a.count),
          byMethod: byMethod.map((m) => ({ method: m.method, count: m._count._all })),
          perDay: datesBetween(from, to).map((date) => ({ date, count: perDay.get(date) ?? 0 })),
          topEmployees: top.map((t) => ({
            employee: names.get(t.employeeId!) ?? null,
            count: t._count._all,
          })),
        },
      },
    };
  }
}
