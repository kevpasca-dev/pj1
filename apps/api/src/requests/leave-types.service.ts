import { Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, softDeleteData } from '@hris/database';
import type { CreateLeaveTypeInput, UpdateLeaveTypeInput } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { resolveCompanyId, withUniqueGuard } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const LEAVE_TYPE_SELECT = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  attendanceStatus: true,
  annualQuota: true,
  accrueMonthly: true,
  carryOverMax: true,
  requiresAttachment: true,
  isPaid: true,
  allowNegative: true,
} satisfies Prisma.LeaveTypeSelect;

export type LeaveTypeRecord = Prisma.LeaveTypeGetPayload<{ select: typeof LEAVE_TYPE_SELECT }>;

export function leaveTypeDto(t: LeaveTypeRecord) {
  return {
    ...t,
    annualQuota: t.annualQuota === null ? null : Number(t.annualQuota),
    carryOverMax: Number(t.carryOverMax),
  };
}

/** Jenis cuti per perusahaan (T-07.01). Dihapus = soft delete; riwayat pengajuan tetap utuh. */
@Injectable()
export class LeaveTypesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const types = await this.prisma.leaveType.findMany({
      where: { companyId: resolveCompanyId(actor, companyId) },
      orderBy: [{ annualQuota: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }],
      select: LEAVE_TYPE_SELECT,
    });
    return types.map(leaveTypeDto);
  }

  async find(actor: AuthUser, id: string): Promise<LeaveTypeRecord> {
    const type = await this.prisma.leaveType.findFirst({
      where: { id, ...(actor.companyId ? { companyId: actor.companyId } : {}) },
      select: LEAVE_TYPE_SELECT,
    });
    if (!type) {
      throw new NotFoundException({
        message: 'Jenis cuti tidak ditemukan',
        code: 'LEAVE_TYPE_NOT_FOUND',
      });
    }
    return type;
  }

  async create(actor: AuthUser, input: CreateLeaveTypeInput) {
    const { companyId, ...data } = input;
    const created = await withUniqueGuard(
      () =>
        this.prisma.leaveType.create({
          data: { ...data, companyId: resolveCompanyId(actor, companyId) },
          select: LEAVE_TYPE_SELECT,
        }),
      `Kode jenis cuti "${data.code}" sudah dipakai`,
      'LEAVE_TYPE_CODE_TAKEN',
    );
    return leaveTypeDto(created);
  }

  async update(actor: AuthUser, id: string, input: UpdateLeaveTypeInput) {
    const current = await this.find(actor, id);
    const quota = input.annualQuota !== undefined ? input.annualQuota : current.annualQuota;
    const data = { ...input };
    // Jenis tanpa kuota tidak punya akrual/carry-over.
    if (quota === null) Object.assign(data, { accrueMonthly: false, carryOverMax: 0 });
    const updated = await this.prisma.leaveType.update({
      where: { id: current.id },
      data,
      select: LEAVE_TYPE_SELECT,
    });
    return leaveTypeDto(updated);
  }

  async remove(actor: AuthUser, id: string) {
    const current = await this.find(actor, id);
    await this.prisma.leaveType.update({ where: { id: current.id }, data: softDeleteData() });
    return { id: current.id };
  }
}
