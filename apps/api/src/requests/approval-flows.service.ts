import { BadRequestException, Injectable } from '@nestjs/common';
import {
  APPROVAL_REQUEST_TYPE_LABEL,
  CONFIGURABLE_REQUEST_TYPES,
  type SaveApprovalFlowInput,
} from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import { resolveCompanyId } from '../common/company-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';

type FlowType = (typeof CONFIGURABLE_REQUEST_TYPES)[number];

const FLOW_SELECT = {
  id: true,
  requestType: true,
  name: true,
  isActive: true,
  updatedAt: true,
  steps: {
    orderBy: { stepOrder: 'asc' as const },
    select: { stepOrder: true, approverType: true, roleId: true, role: { select: { name: true } } },
  },
} as const;

/**
 * Konfigurasi alur persetujuan per jenis pengajuan (T-08.01). Perubahan hanya berlaku untuk
 * pengajuan baru: langkah pengajuan yang sudah ada dibuat saat diajukan.
 * Tanpa konfigurasi (atau nonaktif) dipakai alur bawaan: atasan langsung → HR bila tidak ada.
 */
@Injectable()
export class ApprovalFlowsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, companyId?: string) {
    const company = resolveCompanyId(actor, companyId);
    const [flows, roles] = await Promise.all([
      this.prisma.approvalFlow.findMany({
        where: { companyId: company, requestType: { in: [...CONFIGURABLE_REQUEST_TYPES] } },
        select: FLOW_SELECT,
      }),
      this.prisma.role.findMany({
        where: { OR: [{ companyId: null }, { companyId: company }], code: { not: 'KIOSK' } },
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);
    const byType = new Map(flows.map((f) => [f.requestType, f]));
    return {
      roles,
      flows: CONFIGURABLE_REQUEST_TYPES.map((type) => {
        const flow = byType.get(type);
        return {
          requestType: type,
          label: APPROVAL_REQUEST_TYPE_LABEL[type],
          configured: !!flow,
          id: flow?.id ?? null,
          name: flow?.name ?? `Alur ${APPROVAL_REQUEST_TYPE_LABEL[type]}`,
          isActive: flow?.isActive ?? false,
          updatedAt: flow?.updatedAt ?? null,
          steps: flow
            ? flow.steps.map((s) => ({
                stepOrder: s.stepOrder,
                approverType: s.approverType,
                roleId: s.roleId,
                roleName: s.role?.name ?? null,
              }))
            : [
                {
                  stepOrder: 1,
                  approverType: 'DIRECT_MANAGER' as const,
                  roleId: null,
                  roleName: null,
                },
              ],
        };
      }),
    };
  }

  async save(actor: AuthUser, type: FlowType, input: SaveApprovalFlowInput) {
    const companyId = resolveCompanyId(actor, input.companyId);
    const roleIds = [
      ...new Set(input.steps.map((s) => s.roleId).filter((id): id is string => !!id)),
    ];
    if (roleIds.length) {
      const found = await this.prisma.role.count({
        where: {
          id: { in: roleIds },
          OR: [{ companyId: null }, { companyId }],
          code: { not: 'KIOSK' },
        },
      });
      if (found !== roleIds.length) {
        throw new BadRequestException({
          message: 'Peran pada alur tidak ditemukan di perusahaan ini',
          code: 'INVALID_ROLE',
        });
      }
    }
    const steps = input.steps.map((s, index) => ({
      stepOrder: index + 1,
      approverType: s.approverType,
      roleId: s.approverType === 'ROLE' ? (s.roleId ?? null) : null,
    }));
    await this.prisma.$transaction(async (tx) => {
      const flow = await tx.approvalFlow.upsert({
        where: { companyId_requestType: { companyId, requestType: type } },
        create: { companyId, requestType: type, name: input.name, isActive: input.isActive },
        update: { name: input.name, isActive: input.isActive },
        select: { id: true },
      });
      await tx.approvalFlowStep.deleteMany({ where: { flowId: flow.id } });
      await tx.approvalFlowStep.createMany({
        data: steps.map((s) => ({ ...s, flowId: flow.id })),
      });
    });
    return this.list(actor, companyId);
  }

  /** Hapus konfigurasi → kembali ke alur bawaan. */
  async reset(actor: AuthUser, type: FlowType, companyId?: string) {
    const company = resolveCompanyId(actor, companyId);
    await this.prisma.approvalFlow.deleteMany({ where: { companyId: company, requestType: type } });
    return this.list(actor, company);
  }
}
