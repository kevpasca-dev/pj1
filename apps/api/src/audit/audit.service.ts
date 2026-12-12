import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import {
  addDays,
  buildPaginationMeta,
  type ListAuditLogsQuery,
  resolveCompanySettings,
  zonedTimeToUtc,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditJson } from './redact.js';

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  actorUserId?: string | null;
  companyId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

const ACTOR_SELECT = {
  id: true,
  email: true,
  employee: { select: { fullName: true, employeeNo: true } },
} as const;

const TZ = 'Asia/Jakarta';

/**
 * Audit log aksi sensitif (T-10.01). Penulisan tidak pernah menggagalkan aksi asal: dipanggil
 * setelah aksi berhasil, tanpa await di jalur request, kesalahan hanya dicatat ke log.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Catat tanpa menunggu (untuk jalur request). */
  record(entry: AuditEntry): void {
    void this.write(entry);
  }

  async write(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: entry.action.slice(0, 100),
          entity: entry.entity.slice(0, 50),
          entityId: entry.entityId ? String(entry.entityId).slice(0, 64) : null,
          actorUserId: entry.actorUserId ?? null,
          companyId: entry.companyId ?? null,
          before: (auditJson(entry.before) ?? undefined) as Prisma.InputJsonValue | undefined,
          after: (auditJson(entry.after) ?? undefined) as Prisma.InputJsonValue | undefined,
          ip: entry.ip?.slice(0, 45) ?? null,
          userAgent: entry.userAgent?.slice(0, 255) ?? null,
        },
      });
    } catch (error) {
      this.logger.error(`Audit log gagal ditulis (${entry.action}): ${(error as Error).message}`);
    }
  }

  /** Cakupan baca: Super Admin pusat → semua/filter; lainnya → perusahaannya sendiri. */
  private scope(actor: AuthUser, companyId?: string): Prisma.AuditLogWhereInput {
    if (!actor.companyId) return companyId ? { companyId } : {};
    if (companyId && companyId !== actor.companyId) {
      throw new ForbiddenException({
        message: 'Tidak dapat mengakses audit log perusahaan lain',
        code: 'OTHER_COMPANY',
      });
    }
    return { companyId: actor.companyId };
  }

  async list(actor: AuthUser, query: ListAuditLogsQuery) {
    const and: Prisma.AuditLogWhereInput[] = [this.scope(actor, query.companyId)];
    if (query.actorUserId) and.push({ actorUserId: query.actorUserId });
    if (query.action) and.push({ action: { startsWith: query.action } });
    if (query.entity) and.push({ entity: query.entity });
    if (query.entityId) and.push({ entityId: query.entityId });
    if (query.from) and.push({ createdAt: { gte: zonedTimeToUtc(query.from, 0, TZ) } });
    if (query.to) and.push({ createdAt: { lt: zonedTimeToUtc(addDays(query.to, 1), 0, TZ) } });
    if (query.search) {
      const s = query.search;
      and.push({
        OR: [
          { action: { contains: s, mode: 'insensitive' } },
          { entity: { contains: s, mode: 'insensitive' } },
          { entityId: { contains: s } },
          { ip: { startsWith: s } },
          { actorUser: { email: { contains: s, mode: 'insensitive' } } },
        ],
      });
    }
    const where: Prisma.AuditLogWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          companyId: true,
          action: true,
          entity: true,
          entityId: true,
          ip: true,
          userAgent: true,
          createdAt: true,
          actorUser: { select: ACTOR_SELECT },
        },
      }),
    ]);
    return {
      items: rows.map(({ actorUser, ...r }) => ({
        ...r,
        actor: actorUser ? this.actor(actorUser) : null,
      })),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async get(actor: AuthUser, id: string) {
    const row = await this.prisma.auditLog.findFirst({
      where: { AND: [{ id }, this.scope(actor)] },
      include: { actorUser: { select: ACTOR_SELECT } },
    });
    if (!row)
      throw new NotFoundException({ message: 'Audit log tidak ditemukan', code: 'NOT_FOUND' });
    const { actorUser, actorUserId: _a, ...rest } = row;
    return { ...rest, actor: actorUser ? this.actor(actorUser) : null };
  }

  /** Daftar aksi & entitas yang pernah tercatat (untuk dropdown filter). */
  async facets(actor: AuthUser, companyId?: string) {
    const where = this.scope(actor, companyId);
    const [actions, entities] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        distinct: ['action'],
        select: { action: true },
        take: 300,
      }),
      this.prisma.auditLog.findMany({
        where,
        distinct: ['entity'],
        select: { entity: true },
        take: 100,
      }),
    ]);
    return {
      actions: actions.map((a) => a.action).sort(),
      entities: entities.map((e) => e.entity).sort(),
    };
  }

  private actor(user: {
    id: string;
    email: string;
    employee: { fullName: string; employeeNo: string } | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      fullName: user.employee?.fullName ?? null,
      employeeNo: user.employee?.employeeNo ?? null,
    };
  }

  /** Hapus audit log melewati retensi per perusahaan (T-10.05). Log tanpa perusahaan: retensi bawaan. */
  async purge(now = new Date(), companyIds?: string[]): Promise<number> {
    const companies = await this.prisma.company.findMany({
      where: companyIds ? { id: { in: companyIds } } : {},
      select: { id: true, settings: true },
    });
    let purged = 0;
    for (const company of companies) {
      const days = resolveCompanySettings(company.settings).privacy.auditLogRetentionDays;
      const { count } = await this.prisma.auditLog.deleteMany({
        where: {
          companyId: company.id,
          createdAt: { lt: new Date(now.getTime() - days * 86_400_000) },
        },
      });
      purged += count;
    }
    if (!companyIds) {
      const days = resolveCompanySettings({}).privacy.auditLogRetentionDays;
      const { count } = await this.prisma.auditLog.deleteMany({
        where: { companyId: null, createdAt: { lt: new Date(now.getTime() - days * 86_400_000) } },
      });
      purged += count;
    }
    return purged;
  }
}
