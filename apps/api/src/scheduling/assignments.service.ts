import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma, uuidv7 } from '@hris/database';
import {
  buildPaginationMeta,
  type CreateScheduleAssignmentInput,
  dateRange,
  diffDays,
  type ListScheduleAssignmentsQuery,
  type ScheduleCalendarQuery,
  startOfIsoWeek,
  type UpdateScheduleAssignmentInput,
  weekdayIndex,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import {
  employeeScopeWhere,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import { companyFilter } from '../common/company-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { planAssignmentOverride, shiftForDate, type ShiftInfo } from './schedule-core.js';
import { loadAssignments, loadHolidays, loadRemoteDays } from './schedule-data.js';
import { toShiftDto } from './shifts.service.js';

/** Siapa boleh melihat jadwal siapa: HR seluruh perusahaan, manager timnya, karyawan dirinya. */
export const SCHEDULE_READ_RULE: ScopeRule = {
  company: ['schedule:manage', 'employee:manage', 'attendance:read-all'],
  team: ['attendance:read-team', 'employee:read'],
};

const ASSIGNMENT_LIST_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  cycleAnchorDate: true,
  createdAt: true,
  employee: { select: { id: true, employeeNo: true, fullName: true, companyId: true } },
  schedule: { select: { id: true, name: true, cycleDays: true } },
} satisfies Prisma.ScheduleAssignmentSelect;

type AssignmentListRecord = Prisma.ScheduleAssignmentGetPayload<{
  select: typeof ASSIGNMENT_LIST_SELECT;
}>;

const toListDto = (a: AssignmentListRecord) => ({
  ...a,
  startDate: dateKey(a.startDate),
  endDate: a.endDate ? dateKey(a.endDate) : null,
  cycleAnchorDate: dateKey(a.cycleAnchorDate),
});

/** Kumpulkan id departemen beserta seluruh turunannya. */
function withDescendants(rootId: string, departments: { id: string; parentId: string | null }[]) {
  const children = new Map<string, string[]>();
  for (const d of departments) {
    if (!d.parentId) continue;
    children.set(d.parentId, [...(children.get(d.parentId) ?? []), d.id]);
  }
  const result = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length) {
    for (const child of children.get(queue.shift()!) ?? []) {
      if (!result.has(child)) {
        result.add(child);
        queue.push(child);
      }
    }
  }
  return [...result];
}

@Injectable()
export class ScheduleAssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, query: ListScheduleAssignmentsQuery) {
    const scope = resolveEmployeeScope(actor, SCHEDULE_READ_RULE);
    const where: Prisma.ScheduleAssignmentWhereInput = {
      employee: {
        AND: [
          employeeScopeWhere(scope),
          query.employeeId ? { id: query.employeeId } : {},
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
      },
      ...(query.scheduleId ? { scheduleId: query.scheduleId } : {}),
      ...(query.activeOn
        ? {
            startDate: { lte: dateValue(query.activeOn) },
            OR: [{ endDate: null }, { endDate: { gte: dateValue(query.activeOn) } }],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.scheduleAssignment.findMany({
        where,
        select: ASSIGNMENT_LIST_SELECT,
        orderBy: [{ startDate: 'desc' }, { employee: { fullName: 'asc' } }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.scheduleAssignment.count({ where }),
    ]);
    return {
      items: items.map(toListDto),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  /**
   * Tugaskan pola jadwal ke karyawan/departemen untuk rentang tanggal (T-04.05).
   * Penugasan lama yang beririsan dipotong/digeser/dihapus agar tiap tanggal hanya punya satu jadwal.
   */
  async create(actor: AuthUser, input: CreateScheduleAssignmentInput) {
    const schedule = await this.prisma.workSchedule.findFirst({
      where: { id: input.scheduleId, ...companyFilter(actor) },
      select: { id: true, companyId: true, cycleDays: true },
    });
    if (!schedule) {
      throw new NotFoundException({
        message: 'Pola jadwal tidak ditemukan',
        code: 'SCHEDULE_NOT_FOUND',
      });
    }

    const anchor =
      input.cycleAnchorDate ??
      (schedule.cycleDays === 7 ? startOfIsoWeek(input.startDate) : input.startDate);
    if (schedule.cycleDays === 7 && weekdayIndex(anchor) !== 0) {
      throw new BadRequestException({
        message: 'Untuk pola mingguan, tanggal acuan siklus harus hari Senin',
        code: 'ANCHOR_NOT_MONDAY',
        details: ['cycleAnchorDate: Pilih tanggal hari Senin'],
      });
    }

    const employeeIds = await this.resolveTargets(schedule.companyId, input);
    const endDate = input.endDate ?? null;

    const summary = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.scheduleAssignment.findMany({
        where: { employeeId: { in: employeeIds } },
        select: {
          id: true,
          employeeId: true,
          scheduleId: true,
          startDate: true,
          endDate: true,
          cycleAnchorDate: true,
        },
      });
      let adjusted = 0;
      const byId = new Map(existing.map((e) => [e.id, e]));
      const ops = planAssignmentOverride(
        existing.map((e) => ({
          id: e.id,
          startDate: dateKey(e.startDate),
          endDate: e.endDate ? dateKey(e.endDate) : null,
        })),
        input.startDate,
        endDate,
      );
      for (const op of ops) {
        adjusted++;
        if (op.kind === 'delete') {
          await tx.scheduleAssignment.delete({ where: { id: op.id } });
        } else if (op.kind === 'update') {
          await tx.scheduleAssignment.update({
            where: { id: op.id },
            data: {
              ...(op.startDate ? { startDate: dateValue(op.startDate) } : {}),
              ...(op.endDate ? { endDate: dateValue(op.endDate) } : {}),
            },
          });
        } else {
          const original = byId.get(op.id)!;
          await tx.scheduleAssignment.update({
            where: { id: op.id },
            data: { endDate: dateValue(op.endDate) },
          });
          await tx.scheduleAssignment.create({
            data: {
              id: uuidv7(),
              employeeId: original.employeeId,
              scheduleId: original.scheduleId,
              startDate: dateValue(op.tailStart),
              endDate: op.tailEnd ? dateValue(op.tailEnd) : null,
              cycleAnchorDate: original.cycleAnchorDate,
            },
          });
        }
      }
      await tx.scheduleAssignment.createMany({
        data: employeeIds.map((employeeId) => ({
          id: uuidv7(),
          employeeId,
          scheduleId: schedule.id,
          startDate: dateValue(input.startDate),
          endDate: endDate ? dateValue(endDate) : null,
          cycleAnchorDate: dateValue(anchor),
        })),
      });
      return { created: employeeIds.length, adjusted };
    });

    return { ...summary, cycleAnchorDate: anchor };
  }

  /** Ubah tanggal selesai; tidak boleh menimpa penugasan lain milik karyawan yang sama. */
  async update(actor: AuthUser, id: string, input: UpdateScheduleAssignmentInput) {
    const assignment = await this.findManageable(actor, id);
    const start = dateKey(assignment.startDate);
    if (input.endDate && diffDays(input.endDate, start) < 0) {
      throw new BadRequestException({
        message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
        code: 'VALIDATION_ERROR',
        details: ['endDate: Tanggal selesai tidak boleh sebelum tanggal mulai'],
      });
    }
    const overlap = await this.prisma.scheduleAssignment.findFirst({
      where: {
        id: { not: id },
        employeeId: assignment.employee.id,
        startDate: {
          gt: assignment.startDate,
          ...(input.endDate ? { lte: dateValue(input.endDate) } : {}),
        },
      },
      select: { startDate: true },
      orderBy: { startDate: 'asc' },
    });
    if (overlap) {
      throw new ConflictException({
        message: `Rentang baru menimpa penugasan lain yang mulai ${dateKey(overlap.startDate)}`,
        code: 'ASSIGNMENT_OVERLAP',
      });
    }
    const updated = await this.prisma.scheduleAssignment.update({
      where: { id },
      data: { endDate: input.endDate ? dateValue(input.endDate) : null },
      select: ASSIGNMENT_LIST_SELECT,
    });
    return toListDto(updated);
  }

  async remove(actor: AuthUser, id: string) {
    await this.findManageable(actor, id);
    await this.prisma.scheduleAssignment.delete({ where: { id } });
  }

  /** Kalender penugasan: baris = karyawan, kolom = tanggal (T-04.08). */
  async calendar(actor: AuthUser, query: ScheduleCalendarQuery) {
    const scope = resolveEmployeeScope(actor, SCHEDULE_READ_RULE);
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        employeeScopeWhere(scope),
        query.employeeId ? { id: query.employeeId } : {},
        query.departmentId ? { departmentId: query.departmentId } : {},
        query.workLocationId ? { workLocationId: query.workLocationId } : {},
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
    const [employees, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        select: {
          id: true,
          companyId: true,
          employeeNo: true,
          fullName: true,
          allowRemote: true,
          department: { select: { id: true, name: true } },
        },
        orderBy: [{ fullName: 'asc' }, { employeeNo: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.employee.count({ where }),
    ]);

    const ids = employees.map((e) => e.id);
    const companyIds = [...new Set(employees.map((e) => e.companyId))];
    if (companyIds.length === 0 && actor.companyId) companyIds.push(actor.companyId);
    const [assignments, holidays, remoteDays] = await Promise.all([
      loadAssignments(this.prisma, ids, query.from, query.to),
      loadHolidays(this.prisma, companyIds, query.from, query.to),
      loadRemoteDays(this.prisma, ids, query.from, query.to),
    ]);

    const dates = dateRange(query.from, query.to);
    const legend = new Map<string, ShiftInfo>();
    const rows = employees.map(({ companyId, ...employee }) => ({
      employee,
      days: dates.map((date) => {
        const day = shiftForDate(assignments.get(employee.id) ?? [], date);
        if (day.shift) legend.set(day.shift.id, day.shift);
        return {
          date,
          shiftId: day.shift?.id ?? null,
          assignmentId: day.assignment?.id ?? null,
          scheduleName: day.assignment?.schedule.name ?? null,
          holiday: holidays.get(`${companyId}|${date}`) ?? null,
          remote: employee.allowRemote || remoteDays.has(`${employee.id}|${date}`),
        };
      }),
    }));

    // Kepala kolom: hari libur memakai perusahaan pengguna (atau perusahaan baris pertama).
    const headerCompany = actor.companyId ?? companyIds[0];
    return {
      from: query.from,
      to: query.to,
      dates: dates.map((date) => ({
        date,
        weekday: weekdayIndex(date),
        holiday: headerCompany ? (holidays.get(`${headerCompany}|${date}`) ?? null) : null,
      })),
      shifts: [...legend.values()]
        .sort((a, b) => a.startMinute - b.startMinute)
        .map((s) => toShiftDto(s)),
      rows,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  private async resolveTargets(companyId: string, input: CreateScheduleAssignmentInput) {
    if (input.employeeIds) {
      const unique = [...new Set(input.employeeIds)];
      const found = await this.prisma.employee.findMany({
        where: { id: { in: unique }, companyId },
        select: { id: true },
      });
      if (found.length !== unique.length) {
        throw new BadRequestException({
          message: `${unique.length - found.length} karyawan tidak ditemukan atau sudah nonaktif`,
          code: 'EMPLOYEE_NOT_FOUND',
        });
      }
      return unique;
    }
    const department = await this.prisma.department.findFirst({
      where: { id: input.departmentId!, companyId },
      select: { id: true },
    });
    if (!department) {
      throw new NotFoundException({
        message: 'Departemen tidak ditemukan',
        code: 'DEPARTMENT_NOT_FOUND',
      });
    }
    const departmentIds = input.includeSubDepartments
      ? withDescendants(
          department.id,
          await this.prisma.department.findMany({
            where: { companyId },
            select: { id: true, parentId: true },
          }),
        )
      : [department.id];
    const employees = await this.prisma.employee.findMany({
      where: { companyId, departmentId: { in: departmentIds } },
      select: { id: true },
    });
    if (employees.length === 0) {
      throw new BadRequestException({
        message: 'Departemen ini belum memiliki karyawan aktif',
        code: 'NO_EMPLOYEES',
      });
    }
    return employees.map((e) => e.id);
  }

  private async findManageable(actor: AuthUser, id: string) {
    const assignment = await this.prisma.scheduleAssignment.findFirst({
      where: { id, employee: companyFilter(actor) },
      select: ASSIGNMENT_LIST_SELECT,
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Penugasan jadwal tidak ditemukan',
        code: 'ASSIGNMENT_NOT_FOUND',
      });
    }
    return assignment;
  }
}
