import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma, softDeleteData } from '@hris/database';
import {
  type CreateWorkScheduleInput,
  type UpdateWorkScheduleInput,
  zonedDate,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId } from '../common/company-scope.js';
import { dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SHIFT_SELECT, toShiftDto } from './shifts.service.js';

const SCHEDULE_SELECT = {
  id: true,
  companyId: true,
  name: true,
  cycleDays: true,
  createdAt: true,
  updatedAt: true,
  company: { select: { timezone: true } },
  days: {
    select: { dayIndex: true, shiftId: true, shift: { select: SHIFT_SELECT } },
    orderBy: { dayIndex: 'asc' },
  },
} satisfies Prisma.WorkScheduleSelect;

type ScheduleRecord = Prisma.WorkScheduleGetPayload<{ select: typeof SCHEDULE_SELECT }>;

/** Penugasan yang masih/akan berlaku: tanpa batas atau berakhir ≥ hari ini. */
const activeAssignmentWhere = (today: Date): Prisma.ScheduleAssignmentWhereInput => ({
  OR: [{ endDate: null }, { endDate: { gte: today } }],
  employee: { deletedAt: null },
});

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const schedules = await this.prisma.workSchedule.findMany({
      where: companyFilter(actor, companyId),
      select: SCHEDULE_SELECT,
      orderBy: { name: 'asc' },
    });
    return Promise.all(schedules.map((s) => this.toDto(s)));
  }

  async get(actor: AuthUser, id: string) {
    return this.toDto(await this.findVisible(actor, id));
  }

  async create(actor: AuthUser, input: CreateWorkScheduleInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    await this.assertShifts(companyId, input.days);
    const schedule = await this.prisma.workSchedule.create({
      data: {
        companyId,
        name: input.name,
        cycleDays: input.cycleDays,
        days: { create: input.days.map((shiftId, dayIndex) => ({ dayIndex, shiftId })) },
      },
      select: SCHEDULE_SELECT,
    });
    return this.toDto(schedule);
  }

  async update(actor: AuthUser, id: string, input: UpdateWorkScheduleInput) {
    const current = await this.findVisible(actor, id);
    const days = input.days;
    if (days) {
      if (input.cycleDays === undefined && days.length !== current.cycleDays) {
        throw new BadRequestException({
          message: 'Jumlah hari harus sama dengan panjang siklus',
          code: 'VALIDATION_ERROR',
        });
      }
      await this.assertShifts(current.companyId, days);
    }
    const schedule = await this.prisma.$transaction(async (tx) => {
      if (days) await tx.workScheduleDay.deleteMany({ where: { scheduleId: id } });
      return tx.workSchedule.update({
        where: { id },
        data: {
          name: input.name,
          cycleDays: input.cycleDays,
          ...(days
            ? { days: { create: days.map((shiftId, dayIndex) => ({ dayIndex, shiftId })) } }
            : {}),
        },
        select: SCHEDULE_SELECT,
      });
    });
    return this.toDto(schedule);
  }

  /** Pola yang masih dipakai penugasan aktif/mendatang tidak boleh dihapus. */
  async remove(actor: AuthUser, id: string) {
    const schedule = await this.findVisible(actor, id);
    const today = dateValue(zonedDate(new Date(), schedule.company.timezone));
    const active = await this.prisma.scheduleAssignment.count({
      where: { scheduleId: id, ...activeAssignmentWhere(today) },
    });
    if (active > 0) {
      throw new ConflictException({
        message: `Pola jadwal masih dipakai ${active} penugasan aktif. Akhiri atau ganti penugasannya dahulu.`,
        code: 'SCHEDULE_IN_USE',
      });
    }
    await this.prisma.workSchedule.update({ where: { id }, data: softDeleteData() });
  }

  async findVisible(actor: AuthUser, id: string) {
    const schedule = await this.prisma.workSchedule.findFirst({
      where: { id, ...companyFilter(actor) },
      select: SCHEDULE_SELECT,
    });
    if (!schedule) {
      throw new NotFoundException({
        message: 'Pola jadwal tidak ditemukan',
        code: 'SCHEDULE_NOT_FOUND',
      });
    }
    return schedule;
  }

  private async toDto({ days, company, ...schedule }: ScheduleRecord) {
    const today = dateValue(zonedDate(new Date(), company.timezone));
    const activeAssignments = await this.prisma.scheduleAssignment.count({
      where: { scheduleId: schedule.id, ...activeAssignmentWhere(today) },
    });
    const byIndex = new Map(days.map((d) => [d.dayIndex, d]));
    return {
      ...schedule,
      activeAssignments,
      days: Array.from({ length: schedule.cycleDays }, (_, dayIndex) => {
        const day = byIndex.get(dayIndex);
        return {
          dayIndex,
          shiftId: day?.shiftId ?? null,
          shift: day?.shift ? toShiftDto(day.shift) : null,
        };
      }),
    };
  }

  /** Semua shift harus milik perusahaan yang sama dan belum dihapus. */
  private async assertShifts(companyId: string, days: (string | null)[]) {
    const ids = [...new Set(days.filter((d): d is string => d !== null))];
    if (ids.length === 0) return;
    const found = await this.prisma.shift.count({ where: { id: { in: ids }, companyId } });
    if (found !== ids.length) {
      throw new BadRequestException({
        message: 'Ada shift yang tidak ditemukan di perusahaan ini',
        code: 'SHIFT_NOT_FOUND',
      });
    }
  }
}
