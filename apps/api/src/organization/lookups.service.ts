import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { roleTenantWhere } from '../auth/scope/tenant.js';
import { resolveCompanyId } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Data ringkas untuk dropdown di form (satu request, bukan empat). */
@Injectable()
export class LookupsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(actor: AuthUser, requestedCompanyId?: string) {
    const companyId = resolveCompanyId(actor, requestedCompanyId);
    const [departments, positions, workLocations, roles] = await Promise.all([
      this.prisma.department.findMany({
        where: { companyId },
        select: { id: true, code: true, name: true, parentId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.position.findMany({
        where: { companyId },
        select: { id: true, name: true, level: true },
        orderBy: [{ level: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.workLocation.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      actor.permissions.includes('user:manage')
        ? this.prisma.role.findMany({
            where: { AND: [roleTenantWhere(actor), { OR: [{ companyId: null }, { companyId }] }] },
            select: { id: true, code: true, name: true },
            orderBy: { name: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    return { companyId, departments, positions, workLocations, roles };
  }
}
