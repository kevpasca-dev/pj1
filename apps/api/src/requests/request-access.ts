import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import type { ApprovalRequestType } from '@hris/shared';
import type { AuthUser } from '../auth/auth.types.js';
import {
  assertEmployeeInScope,
  employeeRelationScopeWhere,
  resolveEmployeeScope,
  type ScopeRule,
} from '../auth/scope/employee-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Melihat pengajuan orang lain: HR (seluruh perusahaan) atau atasan (timnya). */
export const REQUEST_READ_RULE: ScopeRule = {
  company: ['leave:manage', 'attendance:read-all'],
  team: ['request:approve'],
};
/** Membatalkan pengajuan orang lain (termasuk yang sudah disetujui). */
export const REQUEST_ADMIN_RULE: ScopeRule = { company: ['leave:manage', 'attendance:manual'] };

export function selfEmployeeId(actor: AuthUser): string {
  if (!actor.employeeId) {
    throw new BadRequestException({
      message: 'Akun ini tidak terhubung dengan data karyawan',
      code: 'EMPLOYEE_REQUIRED',
    });
  }
  return actor.employeeId;
}

export function notFound(label: string): never {
  throw new NotFoundException({ message: `${label} tidak ditemukan`, code: 'REQUEST_NOT_FOUND' });
}

/** Pemilik, penyetuju langkahnya, atau pengguna dengan cakupan karyawan tsb. */
export async function assertRequestAccess(
  prisma: PrismaService,
  actor: AuthUser,
  type: ApprovalRequestType,
  requestId: string,
  employeeId: string,
) {
  if (actor.employeeId === employeeId) return;
  const isApprover = await prisma.approval.count({
    where: {
      requestType: type,
      requestId,
      OR: [{ approverId: actor.id }, { actedById: actor.id }],
    },
  });
  if (isApprover) return;
  await assertEmployeeInScope(prisma, resolveEmployeeScope(actor, REQUEST_READ_RULE), employeeId);
}

/** Bisakah aktor membatalkan pengajuan orang lain (HR)? */
export function canAdminister(actor: AuthUser): boolean {
  const scope = resolveEmployeeScope(actor, REQUEST_ADMIN_RULE);
  return scope.kind === 'ALL' || scope.kind === 'COMPANY';
}

/** Filter daftar pengajuan sesuai cakupan aktor (HR/atasan/diri sendiri). */
export function requestScopeWhere(actor: AuthUser): { employee?: Prisma.EmployeeWhereInput } {
  return employeeRelationScopeWhere(resolveEmployeeScope(actor, REQUEST_READ_RULE));
}

export const yearRange = (year: number) => ({
  gte: new Date(`${year}-01-01T00:00:00Z`),
  lte: new Date(`${year}-12-31T00:00:00Z`),
});
