import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { uuidv7 } from '@hris/database';
import {
  type CreateHolidayInput,
  fixedNationalHolidayDates,
  type GenerateNationalHolidaysInput,
  type HolidayImportResult,
  HolidayType,
  type ImportHolidaysInput,
  type ListHolidaysQuery,
  type UpdateHolidayInput,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { companyFilter, resolveCompanyId, withUniqueGuard } from '../common/company-scope.js';
import { dateKey, dateValue } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';

const HOLIDAY_SELECT = {
  id: true,
  companyId: true,
  date: true,
  name: true,
  type: true,
  createdAt: true,
} as const;

type HolidayRecord = {
  id: string;
  companyId: string;
  date: Date;
  name: string;
  type: HolidayType;
  createdAt: Date;
};

const toDto = (h: HolidayRecord) => ({ ...h, date: dateKey(h.date) });

const DUPLICATE_DATE = 'Sudah ada hari libur pada tanggal ini';

@Injectable()
export class HolidaysService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, query: ListHolidaysQuery) {
    const from = query.from ?? (query.year ? `${query.year}-01-01` : undefined);
    const to = query.to ?? (query.year ? `${query.year}-12-31` : undefined);
    const holidays = await this.prisma.holiday.findMany({
      where: {
        ...companyFilter(actor, query.companyId),
        ...(from || to
          ? {
              date: {
                ...(from ? { gte: dateValue(from) } : {}),
                ...(to ? { lte: dateValue(to) } : {}),
              },
            }
          : {}),
      },
      select: HOLIDAY_SELECT,
      orderBy: { date: 'asc' },
    });
    return holidays.map(toDto);
  }

  async create(actor: AuthUser, input: CreateHolidayInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    const holiday = await withUniqueGuard(
      () =>
        this.prisma.holiday.create({
          data: { companyId, date: dateValue(input.date), name: input.name, type: input.type },
          select: HOLIDAY_SELECT,
        }),
      DUPLICATE_DATE,
      'HOLIDAY_DATE_TAKEN',
    );
    return toDto(holiday);
  }

  async update(actor: AuthUser, id: string, input: UpdateHolidayInput) {
    await this.findVisible(actor, id);
    const holiday = await withUniqueGuard(
      () =>
        this.prisma.holiday.update({
          where: { id },
          data: { ...input, date: input.date ? dateValue(input.date) : undefined },
          select: HOLIDAY_SELECT,
        }),
      DUPLICATE_DATE,
      'HOLIDAY_DATE_TAKEN',
    );
    return toDto(holiday);
  }

  async remove(actor: AuthUser, id: string) {
    await this.findVisible(actor, id);
    await this.prisma.holiday.delete({ where: { id } });
  }

  /**
   * Impor daftar hari libur (mis. SKB 3 Menteri). Tanggal yang sudah ada dilewati,
   * atau ditimpa bila `overwrite`.
   */
  async import(actor: AuthUser, input: ImportHolidaysInput): Promise<HolidayImportResult> {
    const companyId = resolveCompanyId(actor, input.companyId);
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const h of input.holidays) {
      if (seen.has(h.date)) duplicates.add(h.date);
      seen.add(h.date);
    }
    if (duplicates.size > 0) {
      throw new BadRequestException({
        message: `Tanggal ganda dalam daftar impor: ${[...duplicates].join(', ')}`,
        code: 'DUPLICATE_DATES',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.holiday.findMany({
        where: { companyId, date: { in: input.holidays.map((h) => dateValue(h.date)) } },
        select: { id: true, date: true, name: true, type: true },
      });
      const byDate = new Map(existing.map((e) => [dateKey(e.date), e]));
      const result: HolidayImportResult = { created: 0, updated: 0, skipped: 0 };
      const toCreate = [];
      for (const h of input.holidays) {
        const current = byDate.get(h.date);
        if (!current) {
          toCreate.push({
            id: uuidv7(),
            companyId,
            date: dateValue(h.date),
            name: h.name,
            type: h.type,
          });
        } else if (input.overwrite && (current.name !== h.name || current.type !== h.type)) {
          await tx.holiday.update({
            where: { id: current.id },
            data: { name: h.name, type: h.type },
          });
          result.updated++;
        } else {
          result.skipped++;
        }
      }
      if (toCreate.length) await tx.holiday.createMany({ data: toCreate });
      result.created = toCreate.length;
      return result;
    });
  }

  /** Isi otomatis libur nasional bertanggal pasti untuk satu tahun. */
  generateNational(actor: AuthUser, input: GenerateNationalHolidaysInput) {
    return this.import(actor, {
      companyId: input.companyId,
      overwrite: input.overwrite,
      holidays: fixedNationalHolidayDates(input.year).map((h) => ({
        ...h,
        type: HolidayType.NATIONAL,
      })),
    });
  }

  private async findVisible(actor: AuthUser, id: string) {
    const holiday = await this.prisma.holiday.findFirst({
      where: { id, ...companyFilter(actor) },
      select: { id: true },
    });
    if (!holiday) {
      throw new NotFoundException({
        message: 'Hari libur tidak ditemukan',
        code: 'HOLIDAY_NOT_FOUND',
      });
    }
    return holiday;
  }
}
