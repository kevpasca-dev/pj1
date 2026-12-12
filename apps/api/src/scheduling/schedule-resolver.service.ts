import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { addDays, zonedDate } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { assertEmployeeInScope, resolveEmployeeScope } from '../auth/scope/employee-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SCHEDULE_READ_RULE } from './assignments.service.js';
import { resolveSchedule, type ScheduleResolution } from './schedule-core.js';
import { loadAssignments, loadHolidays, loadRemoteDays } from './schedule-data.js';

/**
 * Menentukan shift & tanggal kerja karyawan pada waktu tertentu (T-04.06).
 * Dipakai modul absensi (check-in/out) dan endpoint `GET /schedules/resolve`.
 */
@Injectable()
export class ScheduleResolver {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(employeeId: string, at: Date = new Date()): Promise<ScheduleResolution> {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId },
      select: {
        id: true,
        companyId: true,
        allowRemote: true,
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
    const timeZone = employee.workLocation?.timezone ?? employee.company.timezone;
    const local = zonedDate(at, timeZone);
    const from = addDays(local, -1);
    const to = addDays(local, 1);
    const [assignments, holidays, remoteDays] = await Promise.all([
      loadAssignments(this.prisma, [employee.id], from, to),
      loadHolidays(this.prisma, [employee.companyId], from, to),
      loadRemoteDays(this.prisma, [employee.id], from, to),
    ]);
    const strip = (prefix: string, key: string) => key.slice(prefix.length + 1);
    return resolveSchedule({
      at,
      timeZone,
      assignments: assignments.get(employee.id) ?? [],
      holidays: new Map(
        [...holidays].map(([key, value]) => [strip(employee.companyId, key), value]),
      ),
      remoteDates: new Set([...remoteDays].map((key) => strip(employee.id, key))),
      allowRemote: employee.allowRemote,
    });
  }

  /** Versi endpoint: karyawan lain hanya bila dalam cakupan pengguna. */
  async resolveFor(actor: AuthUser, employeeId: string | undefined, at: string | undefined) {
    const target = employeeId ?? actor.employeeId;
    if (!target) {
      throw new BadRequestException({
        message: 'Akun ini tidak terhubung dengan data karyawan; sebutkan employeeId',
        code: 'EMPLOYEE_REQUIRED',
      });
    }
    if (target !== actor.employeeId) {
      await assertEmployeeInScope(
        this.prisma,
        resolveEmployeeScope(actor, SCHEDULE_READ_RULE),
        target,
      );
    }
    return this.resolve(target, at ? new Date(at) : new Date());
  }
}
