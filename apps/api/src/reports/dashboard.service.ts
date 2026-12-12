import { BadRequestException, Injectable } from '@nestjs/common';
import {
  addDays,
  type DashboardQuery,
  EXCUSED_STATUSES,
  zonedDate,
  zonedTimeToUtc,
} from '@hris/shared';
import { type AuthUser, hasPermission } from '../auth/auth.types.js';
import { type EmployeeScope, resolveEmployeeScope } from '../auth/scope/employee-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ApprovalService } from '../requests/approval.service.js';
import { computeRecap } from './report-core.js';
import {
  type DailyRow,
  REPORT_RULE,
  type ReportContext,
  ReportsService,
} from './reports.service.js';

const TREND_DAYS = 30;
const PRESENT_STATUSES = new Set(['PRESENT', 'LATE', 'EARLY_LEAVE', 'FORGOT_CHECKOUT']);
const EXCUSED = new Set<string>(EXCUSED_STATUSES);

/** Statistik dasbor HR, manager & karyawan (T-09.01, T-09.02). */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly approvals: ApprovalService,
  ) {}

  /** HR: seluruh perusahaan. */
  async hr(actor: AuthUser, query: DashboardQuery) {
    const ctx = await this.reports.context(actor, query, {
      scope: resolveEmployeeScope(actor, REPORT_RULE),
    });
    if (ctx.scope.kind === 'TEAM') return this.overview(actor, ctx, false);
    return this.overview(actor, ctx, true);
  }

  /** Manager: dirinya + bawahan langsung + anggota departemen yang dikepalai. */
  async team(actor: AuthUser) {
    if (!actor.employeeId || !actor.companyId) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    const scope: EmployeeScope = {
      kind: 'TEAM',
      companyId: actor.companyId,
      employeeId: actor.employeeId,
    };
    const ctx = await this.reports.context(actor, {}, { scope });
    return this.overview(actor, ctx, false);
  }

  private async overview(actor: AuthUser, ctx: ReportContext, company: boolean) {
    const rows = await this.reports.dailyRows(ctx, ctx.today);
    const summary = ReportsService.summarizeDaily(rows);
    const trendFrom = addDays(ctx.today, -(TREND_DAYS - 1));
    const [trend, map, pending] = await Promise.all([
      this.trend(ctx, trendFrom),
      company ? this.checkInMap(ctx) : null,
      this.pending(actor, ctx, company),
    ]);
    const byLate = (a: DailyRow, b: DailyRow) => b.lateMinutes - a.lateMinutes;
    const byStart = (a: DailyRow, b: DailyRow) =>
      (a.scheduledStart ?? '').localeCompare(b.scheduledStart ?? '');
    return {
      date: ctx.today,
      company: { id: ctx.companyId, name: ctx.companyName, timeZone: ctx.timeZone },
      summary,
      departments: company ? this.departments(rows) : null,
      lateToday: rows
        .filter((r) => r.state === 'LATE')
        .sort(byLate)
        .slice(0, 10),
      notCheckedIn: rows
        .filter((r) => r.state === 'NOT_CHECKED_IN')
        .sort(byStart)
        .slice(0, 20),
      team: company ? null : rows,
      trend,
      map,
      pending,
    };
  }

  private departments(rows: DailyRow[]) {
    const groups = new Map<string, DailyRow[]>();
    for (const row of rows) {
      const key = row.employee.department ?? 'Tanpa departemen';
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups]
      .map(([name, list]) => ({ name, ...ReportsService.summarizeDaily(list) }))
      .sort((a, b) => b.employees - a.employees || a.name.localeCompare(b.name));
  }

  /** Tren 30 hari dari tabel absensi (GROUP BY tanggal & status, berindeks). */
  private async trend(ctx: ReportContext, from: string) {
    const groups = await this.prisma.attendance.groupBy({
      by: ['workDate', 'status'],
      where: {
        workDate: { gte: dateValue(from), lte: dateValue(ctx.today) },
        employee: ctx.employeeWhere,
      },
      _count: { _all: true },
    });
    const byDate = new Map<
      string,
      { present: number; late: number; absent: number; excused: number }
    >();
    for (let i = 0; i < TREND_DAYS; i++) {
      byDate.set(addDays(from, i), { present: 0, late: 0, absent: 0, excused: 0 });
    }
    for (const g of groups) {
      const entry = byDate.get(dateKey(g.workDate));
      if (!entry) continue;
      const n = g._count._all;
      if (PRESENT_STATUSES.has(g.status)) entry.present += n;
      if (g.status === 'LATE') entry.late += n;
      if (g.status === 'ABSENT') entry.absent += n;
      if (EXCUSED.has(g.status)) entry.excused += n;
    }
    return [...byDate].map(([date, v]) => ({ date, ...v }));
  }

  /** Titik check-in hari ini yang punya GPS + lokasi kerja (FR-DSH-01). */
  private async checkInMap(ctx: ReportContext) {
    const start = zonedTimeToUtc(ctx.today, 0, ctx.timeZone);
    const [logs, locations] = await Promise.all([
      this.prisma.attendanceLog.findMany({
        where: {
          occurredAt: { gte: start },
          latitude: { not: null },
          longitude: { not: null },
          employee: ctx.employeeWhere,
        },
        orderBy: { occurredAt: 'desc' },
        take: 500,
        select: {
          id: true,
          type: true,
          method: true,
          result: true,
          rejectReason: true,
          occurredAt: true,
          latitude: true,
          longitude: true,
          accuracyM: true,
          employee: { select: { fullName: true, employeeNo: true } },
        },
      }),
      this.prisma.workLocation.findMany({
        where: { companyId: ctx.companyId, isActive: true },
        select: { id: true, name: true, latitude: true, longitude: true, radiusM: true },
      }),
    ]);
    return {
      points: logs.map((l) => ({
        ...l,
        occurredAt: l.occurredAt.toISOString(),
        latitude: Number(l.latitude),
        longitude: Number(l.longitude),
      })),
      locations: locations.map((l) => ({
        ...l,
        latitude: Number(l.latitude),
        longitude: Number(l.longitude),
      })),
    };
  }

  private async pending(actor: AuthUser, ctx: ReportContext, company: boolean) {
    const [approvals, faceReviews, attendanceReviews] = await Promise.all([
      hasPermission(actor, 'request:approve')
        ? this.approvals.pendingCount(actor).then((r) => r.count)
        : null,
      company && hasPermission(actor, 'face:review')
        ? this.prisma.faceEnrollment.count({
            where: { status: 'PENDING', employee: { companyId: ctx.companyId } },
          })
        : null,
      hasPermission(actor, 'attendance:review')
        ? this.prisma.attendanceLog.count({
            where: { result: 'PENDING_REVIEW', employee: ctx.employeeWhere },
          })
        : null,
    ]);
    return { approvals, faceReviews, attendanceReviews };
  }

  /** Karyawan: ringkasan bulan ini, pengajuan menunggu, hari libur terdekat (T-09.02). */
  async me(actor: AuthUser) {
    if (!actor.employeeId) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    const scope: EmployeeScope = { kind: 'SELF', employeeId: actor.employeeId };
    const employee = await this.prisma.employee.findFirst({
      where: { id: actor.employeeId },
      select: { companyId: true },
    });
    if (!employee) {
      throw new BadRequestException({
        message: 'Data karyawan tidak ditemukan',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: employee.companyId },
      select: { id: true, name: true, timezone: true },
    });
    const selfCtx: ReportContext = {
      companyId: company.id,
      companyName: company.name,
      timeZone: company.timezone,
      today: zonedDate(new Date(), company.timezone),
      scope,
      employeeWhere: { id: actor.employeeId, companyId: company.id },
    };
    const { from, to } = this.reports.period(selfCtx, {});
    const employees = await this.reports.employees(selfCtx, to);
    const me = employees[0];
    const data = me ? await this.reports.periodData(selfCtx, employees, from, to) : null;
    const recap =
      me && data
        ? computeRecap({
            from,
            to,
            today: selfCtx.today,
            joinDate: dateKey(me.joinDate),
            isWorkingDay: data.isWorkingDay(me.id),
            days: data.days(me.id),
            overtime: data.overtime(me.id),
          })
        : null;
    const [leave, overtime, correction, holidays] = await Promise.all([
      this.prisma.leaveRequest.count({
        where: { employeeId: actor.employeeId, status: 'PENDING' },
      }),
      this.prisma.overtimeRequest.count({
        where: { employeeId: actor.employeeId, status: 'PENDING' },
      }),
      this.prisma.attendanceCorrection.count({
        where: { employeeId: actor.employeeId, status: 'PENDING' },
      }),
      this.prisma.holiday.findMany({
        where: {
          companyId: company.id,
          date: { gte: dateValue(selfCtx.today), lte: dateValue(addDays(selfCtx.today, 60)) },
        },
        orderBy: { date: 'asc' },
        take: 3,
        select: { date: true, name: true, type: true },
      }),
    ]);
    return {
      today: selfCtx.today,
      month: { from, to, recap },
      pendingRequests: { leave, overtime, correction, total: leave + overtime + correction },
      upcomingHolidays: holidays.map((h) => ({ ...h, date: dateKey(h.date) })),
    };
  }
}
