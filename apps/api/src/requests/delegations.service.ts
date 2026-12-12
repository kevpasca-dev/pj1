import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateDelegationInput,
  type ListDelegationsQuery,
  NotificationType,
  zonedDate,
} from '@hris/shared';
import { type AuthUser, hasPermission } from '../auth/auth.types.js';
import { dateKey, dateValue } from '../common/dates.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DELEGATION_SELECT = {
  id: true,
  companyId: true,
  startDate: true,
  endDate: true,
  reason: true,
  revokedAt: true,
  createdAt: true,
  delegator: { select: { id: true, email: true, employee: { select: { fullName: true } } } },
  delegate: { select: { id: true, email: true, employee: { select: { fullName: true } } } },
  createdBy: { select: { id: true, email: true, employee: { select: { fullName: true } } } },
} as const;

type UserRef = { id: string; email: string; employee: { fullName: string } | null } | null;
const person = (u: UserRef) => (u ? { id: u.id, name: u.employee?.fullName ?? u.email } : null);

/**
 * Delegasi persetujuan (T-08.02): selama rentang tanggal (zona waktu perusahaan), penerima
 * delegasi melihat & memutuskan langkah yang ditugaskan langsung ke pemberi delegasi
 * (atasan langsung / kepala departemen). Langkah berbasis peran tidak didelegasikan karena
 * sudah bisa diputuskan pemegang peran lain. Delegasi tidak berantai (satu tingkat).
 */
@Injectable()
export class DelegationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Siapa saja yang boleh mengelola delegasi orang lain (HR). */
  static canManage(actor: AuthUser) {
    return hasPermission(actor, 'settings:manage');
  }

  private async today(companyId: string, now = new Date()) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { timezone: true },
    });
    return zonedDate(now, company?.timezone ?? 'Asia/Jakarta');
  }

  private activeWhere(today: string) {
    return {
      revokedAt: null,
      startDate: { lte: dateValue(today) },
      endDate: { gte: dateValue(today) },
    };
  }

  /** Pemberi delegasi yang hari ini mendelegasikan ke pengguna ini. */
  async activeDelegatorsFor(actor: AuthUser, now = new Date()): Promise<string[]> {
    if (!actor.companyId) return [];
    const today = await this.today(actor.companyId, now);
    const rows = await this.prisma.approvalDelegation.findMany({
      where: { companyId: actor.companyId, delegateId: actor.id, ...this.activeWhere(today) },
      select: { delegatorId: true },
    });
    return [...new Set(rows.map((r) => r.delegatorId))];
  }

  /** Penerima delegasi aktif per pemberi delegasi (untuk notifikasi). */
  async activeDelegatesOf(companyId: string, delegatorIds: string[], now = new Date()) {
    const result = new Map<string, string[]>();
    if (!delegatorIds.length) return result;
    const today = await this.today(companyId, now);
    const rows = await this.prisma.approvalDelegation.findMany({
      where: { companyId, delegatorId: { in: delegatorIds }, ...this.activeWhere(today) },
      select: { delegatorId: true, delegateId: true },
    });
    for (const row of rows) {
      result.set(row.delegatorId, [...(result.get(row.delegatorId) ?? []), row.delegateId]);
    }
    return result;
  }

  // ------------------------------------------------------------------ CRUD

  private companyOf(actor: AuthUser) {
    if (!actor.companyId) {
      throw new BadRequestException({
        message: 'Delegasi hanya untuk akun yang terhubung dengan perusahaan',
        code: 'COMPANY_REQUIRED',
      });
    }
    return actor.companyId;
  }

  async list(actor: AuthUser, query: ListDelegationsQuery) {
    const companyId = this.companyOf(actor);
    if (query.scope === 'company' && !DelegationsService.canManage(actor)) {
      throw new ForbiddenException({
        message: 'Anda tidak berhak melihat semua delegasi',
        code: 'FORBIDDEN',
      });
    }
    const today = await this.today(companyId);
    const rows = await this.prisma.approvalDelegation.findMany({
      where: {
        companyId,
        ...(query.scope === 'mine'
          ? { OR: [{ delegatorId: actor.id }, { delegateId: actor.id }] }
          : {}),
        ...(query.includePast ? {} : { revokedAt: null, endDate: { gte: dateValue(today) } }),
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      select: DELEGATION_SELECT,
    });
    return rows.map((r) => this.toDto(r, today));
  }

  private toDto(r: DelegationRecord, today: string) {
    const start = dateKey(r.startDate);
    const end = dateKey(r.endDate);
    return {
      id: r.id,
      startDate: start,
      endDate: end,
      reason: r.reason,
      revokedAt: r.revokedAt,
      createdAt: r.createdAt,
      status: r.revokedAt
        ? ('REVOKED' as const)
        : end < today
          ? ('EXPIRED' as const)
          : start > today
            ? ('SCHEDULED' as const)
            : ('ACTIVE' as const),
      delegator: person(r.delegator),
      delegate: person(r.delegate),
      createdBy: person(r.createdBy),
    };
  }

  /** Calon penerima delegasi: pengguna aktif lain di perusahaan yang berizin menyetujui. */
  async candidates(actor: AuthUser, search?: string) {
    const companyId = this.companyOf(actor);
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        employee: {
          companyId,
          ...(search
            ? {
                OR: [
                  { fullName: { contains: search, mode: 'insensitive' as const } },
                  { employeeNo: { contains: search, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        role: { permissions: { some: { permission: { key: 'request:approve' } } } },
      },
      orderBy: { employee: { fullName: 'asc' } },
      take: 50,
      select: {
        id: true,
        email: true,
        role: { select: { name: true } },
        employee: { select: { fullName: true, employeeNo: true } },
      },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.employee?.fullName ?? u.email,
      employeeNo: u.employee?.employeeNo ?? null,
      roleName: u.role.name,
    }));
  }

  private async approverInCompany(userId: string, companyId: string, label: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
        isActive: true,
        employee: { companyId },
        role: { permissions: { some: { permission: { key: 'request:approve' } } } },
      },
      select: { id: true, email: true, employee: { select: { fullName: true } } },
    });
    if (!user) {
      throw new BadRequestException({
        message: `${label} harus pengguna aktif di perusahaan yang berhak menyetujui pengajuan`,
        code: 'INVALID_DELEGATION_USER',
      });
    }
    return user;
  }

  async create(actor: AuthUser, input: CreateDelegationInput) {
    const companyId = this.companyOf(actor);
    const delegatorId = input.delegatorId ?? actor.id;
    if (delegatorId !== actor.id && !DelegationsService.canManage(actor)) {
      throw new ForbiddenException({
        message: 'Anda hanya dapat mendelegasikan persetujuan milik sendiri',
        code: 'FORBIDDEN',
      });
    }
    if (delegatorId === input.delegateId) {
      throw new BadRequestException({
        message: 'Tidak dapat mendelegasikan ke diri sendiri',
        code: 'SELF_DELEGATION',
      });
    }
    const today = await this.today(companyId);
    if (input.endDate < today) {
      throw new BadRequestException({
        message: 'Tanggal selesai delegasi sudah lewat',
        code: 'DELEGATION_PAST',
      });
    }
    const delegator = await this.approverInCompany(delegatorId, companyId, 'Pemberi delegasi');
    await this.approverInCompany(input.delegateId, companyId, 'Penerima delegasi');
    const overlap = await this.prisma.approvalDelegation.findFirst({
      where: {
        delegatorId,
        revokedAt: null,
        startDate: { lte: dateValue(input.endDate) },
        endDate: { gte: dateValue(input.startDate) },
      },
      select: { id: true },
    });
    if (overlap) {
      throw new ConflictException({
        message: 'Sudah ada delegasi aktif yang beririsan pada rentang tanggal ini',
        code: 'DELEGATION_OVERLAP',
      });
    }
    const created = await this.prisma.approvalDelegation.create({
      data: {
        companyId,
        delegatorId,
        delegateId: input.delegateId,
        startDate: dateValue(input.startDate),
        endDate: dateValue(input.endDate),
        reason: input.reason ?? null,
        createdById: actor.id,
      },
      select: DELEGATION_SELECT,
    });
    const delegatorName = delegator.employee?.fullName ?? delegator.email;
    this.notifications.dispatch([input.delegateId], {
      type: NotificationType.DELEGATION_ASSIGNED,
      title: 'Anda menerima delegasi persetujuan',
      body: `${delegatorName} mendelegasikan persetujuan pengajuan kepada Anda pada ${input.startDate} s.d. ${input.endDate}.`,
      url: '/tim/persetujuan',
      data: { delegationId: created.id },
    });
    return this.toDto(created, today);
  }

  async revoke(actor: AuthUser, id: string) {
    const companyId = this.companyOf(actor);
    const row = await this.prisma.approvalDelegation.findFirst({
      where: { id, companyId },
      select: { id: true, delegatorId: true, createdById: true, revokedAt: true },
    });
    if (!row) {
      throw new NotFoundException({
        message: 'Delegasi tidak ditemukan',
        code: 'DELEGATION_NOT_FOUND',
      });
    }
    const allowed =
      row.delegatorId === actor.id ||
      row.createdById === actor.id ||
      DelegationsService.canManage(actor);
    if (!allowed) {
      throw new ForbiddenException({
        message: 'Anda tidak berhak mencabut delegasi ini',
        code: 'FORBIDDEN',
      });
    }
    if (row.revokedAt) {
      throw new ConflictException({
        message: 'Delegasi sudah dicabut',
        code: 'DELEGATION_REVOKED',
      });
    }
    const updated = await this.prisma.approvalDelegation.update({
      where: { id },
      data: { revokedAt: new Date() },
      select: DELEGATION_SELECT,
    });
    return this.toDto(updated, await this.today(companyId));
  }
}

type DelegationRecord = {
  id: string;
  companyId: string;
  startDate: Date;
  endDate: Date;
  reason: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  delegator: UserRef;
  delegate: UserRef;
  createdBy: UserRef;
};
