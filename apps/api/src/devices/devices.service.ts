import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import { type ListDevicesQuery, buildPaginationMeta } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { isCrossCompany } from '../auth/scope/tenant.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DEVICE_SELECT = {
  id: true,
  type: true,
  name: true,
  isTrusted: true,
  lastSeenAt: true,
  createdAt: true,
  employee: { select: { id: true, employeeNo: true, fullName: true } },
} satisfies Prisma.DeviceSelect;

/** Manajemen perangkat karyawan untuk device binding (T-02.12). */
@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  private tenantWhere(actor: AuthUser): Prisma.DeviceWhereInput {
    return {
      type: 'EMPLOYEE',
      ...(isCrossCompany(actor) ? {} : { employee: { companyId: actor.companyId! } }),
    };
  }

  listMine(actor: AuthUser) {
    if (!actor.employeeId) return [];
    return this.prisma.device.findMany({
      where: { employeeId: actor.employeeId },
      select: DEVICE_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async list(actor: AuthUser, query: ListDevicesQuery) {
    const where: Prisma.DeviceWhereInput = {
      AND: [
        this.tenantWhere(actor),
        query.employeeId ? { employeeId: query.employeeId } : {},
        query.isTrusted === undefined ? {} : { isTrusted: query.isTrusted },
        query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' } },
                { employee: { fullName: { contains: query.search, mode: 'insensitive' } } },
                { employee: { employeeNo: { contains: query.search, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.device.count({ where }),
      this.prisma.device.findMany({
        where,
        select: DEVICE_SELECT,
        // Perangkat yang menunggu persetujuan tampil lebih dulu.
        orderBy: [{ isTrusted: 'asc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items, meta: buildPaginationMeta(query.page, query.pageSize, total) };
  }

  async setTrusted(actor: AuthUser, id: string, isTrusted: boolean) {
    await this.findVisible(actor, id);
    return this.prisma.device.update({ where: { id }, data: { isTrusted }, select: DEVICE_SELECT });
  }

  /** Hapus perangkat & cabut sesi yang login dari perangkat itu. */
  async remove(actor: AuthUser, id: string) {
    await this.findVisible(actor, id);
    await this.prisma.$transaction([
      this.prisma.refreshToken.updateMany({
        where: { deviceId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.device.delete({ where: { id } }),
    ]);
  }

  private async findVisible(actor: AuthUser, id: string) {
    const device = await this.prisma.device.findFirst({
      where: { AND: [{ id }, this.tenantWhere(actor)] },
      select: { id: true },
    });
    if (!device) {
      throw new NotFoundException({
        message: 'Perangkat tidak ditemukan',
        code: 'DEVICE_NOT_FOUND',
      });
    }
    return device;
  }
}
