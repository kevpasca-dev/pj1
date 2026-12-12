import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, softDeleteData } from '@hris/database';
import {
  type CreateShiftInput,
  formatTimeOfDay,
  shiftDurationMinutes,
  type UpdateShiftInput,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId, withUniqueGuard } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const SHIFT_SELECT = {
  id: true,
  companyId: true,
  name: true,
  code: true,
  startMinute: true,
  endMinute: true,
  crossesMidnight: true,
  lateToleranceMin: true,
  earlyCheckinMin: true,
  breakMinutes: true,
  color: true,
} satisfies Prisma.ShiftSelect;

export type ShiftRecord = Prisma.ShiftGetPayload<{ select: typeof SHIFT_SELECT }>;

export function toShiftDto<T extends Omit<ShiftRecord, 'companyId'>>(shift: T) {
  const duration = shiftDurationMinutes(shift.startMinute, shift.endMinute);
  return {
    ...shift,
    startTime: formatTimeOfDay(shift.startMinute),
    endTime: formatTimeOfDay(shift.endMinute),
    durationMinutes: duration,
    workMinutes: Math.max(0, duration - shift.breakMinutes),
  };
}

const DUPLICATE_CODE = 'Kode shift sudah dipakai (termasuk shift yang sudah dihapus)';

function timeData(input: { startTime?: number; endTime?: number }) {
  if (input.startTime === undefined || input.endTime === undefined) return {};
  return {
    startMinute: input.startTime,
    endMinute: input.endTime,
    crossesMidnight: input.endTime <= input.startTime,
  };
}

@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const shifts = await this.prisma.shift.findMany({
      where: companyFilter(actor, companyId),
      select: { ...SHIFT_SELECT, _count: { select: { scheduleDays: true } } },
      orderBy: [{ startMinute: 'asc' }, { code: 'asc' }],
    });
    return shifts.map(({ _count, ...shift }) => ({
      ...toShiftDto(shift),
      scheduleDayCount: _count.scheduleDays,
    }));
  }

  async create(actor: AuthUser, input: CreateShiftInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    const shift = await withUniqueGuard(
      () =>
        this.prisma.shift.create({
          data: {
            companyId,
            name: input.name,
            code: input.code,
            startMinute: input.startTime,
            endMinute: input.endTime,
            crossesMidnight: input.endTime <= input.startTime,
            lateToleranceMin: input.lateToleranceMin,
            earlyCheckinMin: input.earlyCheckinMin,
            breakMinutes: input.breakMinutes,
            color: input.color ?? null,
          },
          select: SHIFT_SELECT,
        }),
      DUPLICATE_CODE,
      'SHIFT_CODE_TAKEN',
    );
    return toShiftDto(shift);
  }

  async update(actor: AuthUser, id: string, input: UpdateShiftInput) {
    await this.findVisible(actor, id);
    const { startTime, endTime, ...rest } = input;
    const shift = await withUniqueGuard(
      () =>
        this.prisma.shift.update({
          where: { id },
          data: { ...rest, ...timeData({ startTime, endTime }) },
          select: SHIFT_SELECT,
        }),
      DUPLICATE_CODE,
      'SHIFT_CODE_TAKEN',
    );
    return toShiftDto(shift);
  }

  /** Shift yang masih dipakai pola jadwal aktif tidak boleh dihapus. */
  async remove(actor: AuthUser, id: string) {
    await this.findVisible(actor, id);
    const usage = await this.prisma.workScheduleDay.findMany({
      where: { shiftId: id, schedule: { deletedAt: null } },
      select: { schedule: { select: { name: true } } },
      distinct: ['scheduleId'],
    });
    if (usage.length > 0) {
      const names = usage.map((u) => u.schedule.name).join(', ');
      throw new ConflictException({
        message: `Shift masih dipakai pola jadwal: ${names}`,
        code: 'SHIFT_IN_USE',
      });
    }
    await this.prisma.shift.update({ where: { id }, data: softDeleteData() });
  }

  async findVisible(actor: AuthUser, id: string) {
    const shift = await this.prisma.shift.findFirst({
      where: { id, ...companyFilter(actor) },
      select: SHIFT_SELECT,
    });
    if (!shift) {
      throw new NotFoundException({ message: 'Shift tidak ditemukan', code: 'SHIFT_NOT_FOUND' });
    }
    return shift;
  }
}
