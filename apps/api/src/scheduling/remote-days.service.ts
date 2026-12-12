import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, uuidv7 } from '@hris/database';
import {
  buildPaginationMeta,
  type CreateRemoteWorkDaysInput,
  dateRange,
  type ListRemoteWorkDaysQuery,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { employeeScopeWhere, resolveEmployeeScope } from '../auth/scope/employee-scope.js';
import { companyFilter } from '../common/company-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SCHEDULE_READ_RULE } from './assignments.service.js';

const REMOTE_SELECT = {
  id: true,
  date: true,
  reason: true,
  createdAt: true,
  employee: { select: { id: true, employeeNo: true, fullName: true } },
  createdBy: { select: { id: true, email: true } },
} satisfies Prisma.RemoteWorkDaySelect;

type RemoteRecord = Prisma.RemoteWorkDayGetPayload<{ select: typeof REMOTE_SELECT }>;

const toDto = (r: RemoteRecord) => ({ ...r, date: dateKey(r.date) });

/** Izin WFH/remote per tanggal (T-04.10). Izin per karyawan memakai Employee.allowRemote. */
@Injectable()
export class RemoteDaysService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, query: ListRemoteWorkDaysQuery) {
    const scope = resolveEmployeeScope(actor, SCHEDULE_READ_RULE);
    const where: Prisma.RemoteWorkDayWhereInput = {
      date: { gte: dateValue(query.from), lte: dateValue(query.to) },
      employee: {
        AND: [
          employeeScopeWhere(scope),
          query.employeeId ? { id: query.employeeId } : {},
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
    };
    const [items, total] = await Promise.all([
      this.prisma.remoteWorkDay.findMany({
        where,
        select: REMOTE_SELECT,
        orderBy: [{ date: 'asc' }, { employee: { fullName: 'asc' } }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.remoteWorkDay.count({ where }),
    ]);
    return {
      items: items.map(toDto),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async create(actor: AuthUser, input: CreateRemoteWorkDaysInput) {
    const employeeIds = [...new Set(input.employeeIds)];
    const found = await this.prisma.employee.count({
      where: { id: { in: employeeIds }, ...companyFilter(actor) },
    });
    if (found !== employeeIds.length) {
      throw new BadRequestException({
        message: `${employeeIds.length - found} karyawan tidak ditemukan atau sudah nonaktif`,
        code: 'EMPLOYEE_NOT_FOUND',
      });
    }
    const dates = dateRange(input.startDate, input.endDate);
    const data = employeeIds.flatMap((employeeId) =>
      dates.map((date) => ({
        id: uuidv7(),
        employeeId,
        date: dateValue(date),
        reason: input.reason ?? null,
        createdById: actor.id,
      })),
    );
    const { count } = await this.prisma.remoteWorkDay.createMany({ data, skipDuplicates: true });
    return { created: count, skipped: data.length - count };
  }

  async remove(actor: AuthUser, id: string) {
    const day = await this.prisma.remoteWorkDay.findFirst({
      where: { id, employee: companyFilter(actor) },
      select: { id: true },
    });
    if (!day) {
      throw new NotFoundException({
        message: 'Izin WFH tidak ditemukan',
        code: 'REMOTE_DAY_NOT_FOUND',
      });
    }
    await this.prisma.remoteWorkDay.delete({ where: { id } });
  }
}
