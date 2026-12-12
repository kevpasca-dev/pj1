import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { uuidv7 } from '@hris/database';
import {
  type AdjustLeaveBalanceInput,
  availableLeave,
  computeCarryOver,
  computeEntitlement,
  type ListLeaveBalancesQuery,
  zonedDate,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  employeeScopeWhere,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import { resolveCompanyId } from '../common/company-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LEAVE_TYPE_SELECT, type LeaveTypeRecord, leaveTypeDto } from './leave-types.service.js';

/** HR (leave:manage) melihat & mengubah saldo seluruh perusahaan; atasan melihat timnya. */
export const LEAVE_MANAGE_RULE: ScopeRule = { company: ['leave:manage'] };
export const LEAVE_READ_RULE: ScopeRule = {
  company: ['leave:manage'],
  team: ['request:approve'],
};

const num = (value: unknown) => Number(value ?? 0);
const round1 = (value: number) => Math.round(value * 10) / 10;

interface BalanceRow {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  entitled: number;
  carriedOver: number;
  adjustment: number;
  used: number;
}

/**
 * Saldo cuti (T-07.02):
 * - `sync` membuat/menyegarkan baris saldo: hak (proporsional sejak bulan masuk, akrual bulanan
 *   sampai bulan berjalan), carry-over dari sisa tahun lalu (dibatasi `carryOverMax`), dan
 *   `used` dihitung ulang dari pengajuan yang disetujui. Penyesuaian manual tidak disentuh.
 * - Dipanggil saat saldo dibaca, saat pengajuan, dan oleh job bulanan.
 */
@Injectable()
export class LeaveBalanceService {
  private readonly logger = new Logger(LeaveBalanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async companyInfo(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, timezone: true },
    });
    if (!company) {
      throw new NotFoundException({
        message: 'Perusahaan tidak ditemukan',
        code: 'COMPANY_NOT_FOUND',
      });
    }
    return company;
  }

  /** Tahun & bulan berjalan menurut zona waktu perusahaan. */
  async currentYearMonth(companyId: string, now = new Date()) {
    const company = await this.companyInfo(companyId);
    const today = zonedDate(now, company.timezone);
    return { today, year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  }

  async quotaTypes(companyId: string): Promise<LeaveTypeRecord[]> {
    return this.prisma.leaveType.findMany({
      where: { companyId, annualQuota: { not: null } },
      select: LEAVE_TYPE_SELECT,
    });
  }

  async sync(
    companyId: string,
    year: number,
    options: { employeeIds?: string[]; now?: Date } = {},
  ): Promise<{ employees: number; created: number; updated: number }> {
    const { year: currentYear, month } = await this.currentYearMonth(companyId, options.now);
    const asOfMonth = year < currentYear ? 12 : year > currentYear ? 0 : month;
    const [types, employees] = await Promise.all([
      this.quotaTypes(companyId),
      this.prisma.employee.findMany({
        where: {
          companyId,
          joinDate: { lte: dateValue(`${year}-12-31`) },
          ...(options.employeeIds ? { id: { in: options.employeeIds } } : {}),
        },
        select: { id: true, joinDate: true },
      }),
    ]);
    if (!types.length || !employees.length)
      return { employees: employees.length, created: 0, updated: 0 };
    const employeeIds = employees.map((e) => e.id);
    const typeIds = types.map((t) => t.id);
    const [current, previous, usedThisYear] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: { employeeId: { in: employeeIds }, leaveTypeId: { in: typeIds }, year },
      }),
      this.prisma.leaveBalance.findMany({
        where: { employeeId: { in: employeeIds }, leaveTypeId: { in: typeIds }, year: year - 1 },
      }),
      this.usedDays(employeeIds, typeIds, year),
    ]);
    const key = (employeeId: string, typeId: string) => `${employeeId}|${typeId}`;
    const currentMap = new Map(current.map((b) => [key(b.employeeId, b.leaveTypeId), b]));
    const previousMap = new Map(previous.map((b) => [key(b.employeeId, b.leaveTypeId), b]));

    const creates: {
      id: string;
      employeeId: string;
      leaveTypeId: string;
      year: number;
      entitled: number;
      carriedOver: number;
      used: number;
    }[] = [];
    let updated = 0;
    for (const employee of employees) {
      for (const type of types) {
        const k = key(employee.id, type.id);
        const entitled = computeEntitlement({
          annualQuota: num(type.annualQuota),
          accrueMonthly: type.accrueMonthly,
          year,
          joinDate: dateKey(employee.joinDate),
          asOfMonth,
        });
        const prev = previousMap.get(k);
        const carriedOver = prev
          ? computeCarryOver(
              num(prev.entitled) + num(prev.carriedOver) + num(prev.adjustment) - num(prev.used),
              num(type.carryOverMax),
            )
          : 0;
        const used = usedThisYear.get(k) ?? 0;
        const existing = currentMap.get(k);
        if (!existing) {
          creates.push({
            id: uuidv7(),
            employeeId: employee.id,
            leaveTypeId: type.id,
            year,
            entitled,
            carriedOver,
            used,
          });
          continue;
        }
        if (
          num(existing.entitled) !== entitled ||
          num(existing.carriedOver) !== carriedOver ||
          num(existing.used) !== used
        ) {
          await this.prisma.leaveBalance.update({
            where: { id: existing.id },
            data: { entitled, carriedOver, used },
          });
          updated++;
        }
      }
    }
    if (creates.length) {
      await this.prisma.leaveBalance.createMany({ data: creates, skipDuplicates: true });
    }
    return { employees: employees.length, created: creates.length, updated };
  }

  /** Total hari cuti disetujui per (karyawan, jenis) pada tahun itu. */
  private async usedDays(employeeIds: string[], typeIds: string[], year: number) {
    return this.sumDays(employeeIds, typeIds, year, 'APPROVED');
  }

  private async sumDays(
    employeeIds: string[],
    typeIds: string[] | null,
    year: number,
    status: 'APPROVED' | 'PENDING',
  ) {
    const rows = await this.prisma.leaveRequest.groupBy({
      by: ['employeeId', 'leaveTypeId'],
      where: {
        employeeId: { in: employeeIds },
        ...(typeIds ? { leaveTypeId: { in: typeIds } } : {}),
        status,
        startDate: { gte: dateValue(`${year}-01-01`), lte: dateValue(`${year}-12-31`) },
      },
      _sum: { totalDays: true },
    });
    return new Map(rows.map((r) => [`${r.employeeId}|${r.leaveTypeId}`, num(r._sum.totalDays)]));
  }

  /** Saldo semua jenis cuti seorang karyawan untuk satu tahun. */
  async summary(employeeId: string, year?: number) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: { id: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException({
        message: 'Karyawan tidak ditemukan',
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    const targetYear = year ?? (await this.currentYearMonth(employee.companyId)).year;
    await this.sync(employee.companyId, targetYear, { employeeIds: [employee.id] });
    const [types, balances, approved, pending] = await Promise.all([
      this.prisma.leaveType.findMany({
        where: { companyId: employee.companyId },
        orderBy: [{ annualQuota: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }],
        select: LEAVE_TYPE_SELECT,
      }),
      this.prisma.leaveBalance.findMany({ where: { employeeId, year: targetYear } }),
      this.sumDays([employeeId], null, targetYear, 'APPROVED'),
      this.sumDays([employeeId], null, targetYear, 'PENDING'),
    ]);
    const balanceOf = new Map(balances.map((b) => [b.leaveTypeId, b]));
    return {
      employeeId,
      year: targetYear,
      items: types.map((type) => {
        const k = `${employeeId}|${type.id}`;
        const balance = type.annualQuota === null ? undefined : balanceOf.get(type.id);
        return this.figures(
          type,
          balance ? this.row(balance) : null,
          approved.get(k) ?? 0,
          pending.get(k) ?? 0,
        );
      }),
    };
  }

  private row(b: {
    id: string;
    employeeId: string;
    leaveTypeId: string;
    entitled: unknown;
    carriedOver: unknown;
    adjustment: unknown;
    used: unknown;
  }): BalanceRow {
    return {
      id: b.id,
      employeeId: b.employeeId,
      leaveTypeId: b.leaveTypeId,
      entitled: num(b.entitled),
      carriedOver: num(b.carriedOver),
      adjustment: num(b.adjustment),
      used: num(b.used),
    };
  }

  private figures(
    type: LeaveTypeRecord,
    balance: BalanceRow | null,
    approved: number,
    pending: number,
  ) {
    const limited = type.annualQuota !== null;
    const base = {
      balanceId: balance?.id ?? null,
      leaveType: leaveTypeDto(type),
      used: round1(balance?.used ?? approved),
      pending: round1(pending),
    };
    if (!limited || !balance) {
      return {
        ...base,
        limited,
        entitled: null,
        carriedOver: null,
        adjustment: null,
        available: null,
      };
    }
    return {
      ...base,
      limited,
      entitled: balance.entitled,
      carriedOver: balance.carriedOver,
      adjustment: balance.adjustment,
      available: availableLeave({ ...balance, pending }),
    };
  }

  /** Sisa saldo yang bisa diajukan untuk satu jenis (null = tanpa kuota). */
  async available(
    employeeId: string,
    type: LeaveTypeRecord,
    year: number,
    excludeRequestId?: string,
  ) {
    if (type.annualQuota === null) return null;
    await this.sync(type.companyId, year, { employeeIds: [employeeId] });
    const [balance, pending] = await Promise.all([
      this.prisma.leaveBalance.findUnique({
        where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: type.id, year } },
      }),
      this.prisma.leaveRequest.aggregate({
        where: {
          employeeId,
          leaveTypeId: type.id,
          status: 'PENDING',
          startDate: { gte: dateValue(`${year}-01-01`), lte: dateValue(`${year}-12-31`) },
          ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
        },
        _sum: { totalDays: true },
      }),
    ]);
    if (!balance) return 0;
    return availableLeave({ ...this.row(balance), pending: num(pending._sum.totalDays) });
  }

  // ------------------------------------------------------------------ HR (T-07.12)

  async list(actor: AuthUser, query: ListLeaveBalancesQuery) {
    const companyId = resolveCompanyId(actor, query.companyId);
    const scope = resolveEmployeeScope(actor, LEAVE_READ_RULE);
    const year = query.year ?? (await this.currentYearMonth(companyId)).year;
    const where = {
      AND: [
        { companyId },
        employeeScopeWhere(scope),
        query.departmentId ? { departmentId: query.departmentId } : {},
        query.search
          ? {
              OR: [
                { fullName: { contains: query.search, mode: 'insensitive' as const } },
                { employeeNo: { contains: query.search, mode: 'insensitive' as const } },
              ],
            }
          : {},
      ],
    };
    const [total, employees] = await Promise.all([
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
          department: { select: { name: true } },
        },
      }),
    ]);
    const ids = employees.map((e) => e.id);
    if (ids.length) await this.sync(companyId, year, { employeeIds: ids });
    const types = (await this.quotaTypes(companyId)).filter(
      (t) => !query.leaveTypeId || t.id === query.leaveTypeId,
    );
    const typeIds = types.map((t) => t.id);
    const [balances, pending] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: { employeeId: { in: ids }, leaveTypeId: { in: typeIds }, year },
      }),
      this.sumDays(ids, typeIds, year, 'PENDING'),
    ]);
    const balanceOf = new Map(
      balances.map((b) => [`${b.employeeId}|${b.leaveTypeId}`, this.row(b)]),
    );
    return {
      items: employees.map((employee) => ({
        employee: {
          id: employee.id,
          fullName: employee.fullName,
          employeeNo: employee.employeeNo,
          departmentName: employee.department?.name ?? null,
        },
        year,
        balances: types.map((type) => {
          const k = `${employee.id}|${type.id}`;
          return this.figures(type, balanceOf.get(k) ?? null, 0, pending.get(k) ?? 0);
        }),
      })),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async adjust(actor: AuthUser, input: AdjustLeaveBalanceInput) {
    const scope = resolveEmployeeScope(actor, LEAVE_MANAGE_RULE);
    await assertEmployeeInScope(this.prisma, scope, input.employeeId);
    const type = await this.prisma.leaveType.findFirst({
      where: { id: input.leaveTypeId, company: { employees: { some: { id: input.employeeId } } } },
      select: LEAVE_TYPE_SELECT,
    });
    if (!type) {
      throw new NotFoundException({
        message: 'Jenis cuti tidak ditemukan',
        code: 'LEAVE_TYPE_NOT_FOUND',
      });
    }
    if (type.annualQuota === null) {
      throw new BadRequestException({
        message: 'Jenis cuti tanpa kuota tidak memiliki saldo',
        code: 'LEAVE_TYPE_UNLIMITED',
      });
    }
    await this.sync(type.companyId, input.year, { employeeIds: [input.employeeId] });
    const balance = await this.prisma.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId: input.employeeId,
          leaveTypeId: type.id,
          year: input.year,
        },
      },
      select: { id: true },
    });
    if (!balance) {
      throw new BadRequestException({
        message: 'Karyawan belum bergabung pada tahun tersebut',
        code: 'BALANCE_NOT_AVAILABLE',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { adjustment: { increment: input.delta } },
      });
      await tx.leaveBalanceAdjustment.create({
        data: {
          balanceId: balance.id,
          delta: input.delta,
          note: input.note,
          createdById: actor.id,
        },
      });
    });
    return this.summary(input.employeeId, input.year);
  }

  async adjustments(actor: AuthUser, balanceId: string) {
    const balance = await this.prisma.leaveBalance.findUnique({
      where: { id: balanceId },
      select: { employeeId: true },
    });
    if (!balance) {
      throw new NotFoundException({ message: 'Saldo tidak ditemukan', code: 'BALANCE_NOT_FOUND' });
    }
    await assertEmployeeInScope(
      this.prisma,
      resolveEmployeeScope(actor, LEAVE_READ_RULE),
      balance.employeeId,
    );
    const rows = await this.prisma.leaveBalanceAdjustment.findMany({
      where: { balanceId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        delta: true,
        note: true,
        createdAt: true,
        createdBy: { select: { email: true, employee: { select: { fullName: true } } } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      delta: num(r.delta),
      note: r.note,
      createdAt: r.createdAt,
      createdByName: r.createdBy?.employee?.fullName ?? r.createdBy?.email ?? null,
    }));
  }

  /** Generate/segarkan saldo seluruh karyawan (HR atau job bulanan). */
  async generate(actor: AuthUser | null, input: { companyId?: string; year: number }) {
    const companyId = actor ? resolveCompanyId(actor, input.companyId) : input.companyId!;
    const result = await this.sync(companyId, input.year);
    this.logger.log(
      `Saldo cuti ${input.year} perusahaan ${companyId}: ${result.created} dibuat, ${result.updated} diperbarui`,
    );
    return { year: input.year, ...result };
  }
}
