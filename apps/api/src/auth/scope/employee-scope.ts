import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import type { Permission } from '@hris/shared';
import type { AuthUser } from '../auth.types.js';

/**
 * Cakupan data karyawan yang boleh diakses pengguna (T-02.06):
 * - ALL      : semua perusahaan (Super Admin tanpa perusahaan)
 * - COMPANY  : semua karyawan di perusahaannya (HR)
 * - TEAM     : dirinya + bawahan langsung + anggota departemen yang ia kepalai (Manager)
 * - SELF     : hanya dirinya (Karyawan)
 * - NONE     : tidak ada (mis. akun tanpa data karyawan & tanpa izin)
 */
export type EmployeeScope =
  | { kind: 'ALL' }
  | { kind: 'COMPANY'; companyId: string }
  | { kind: 'TEAM'; companyId: string; employeeId: string }
  | { kind: 'SELF'; employeeId: string }
  | { kind: 'NONE' };

export interface ScopeRule {
  /** Izin yang memberi akses ke seluruh perusahaan. */
  company: Permission[];
  /** Izin yang memberi akses ke tim/bawahan. */
  team?: Permission[];
}

/** Aturan umum untuk membaca data karyawan & absensi. */
export const EMPLOYEE_READ_RULE: ScopeRule = {
  company: ['employee:manage', 'attendance:read-all'],
  team: ['attendance:read-team', 'employee:read'],
};

export function resolveEmployeeScope(user: AuthUser, rule: ScopeRule): EmployeeScope {
  const has = (list: Permission[] | undefined) => !!list?.some((p) => user.permissions.includes(p));

  if (has(rule.company)) {
    return user.companyId ? { kind: 'COMPANY', companyId: user.companyId } : { kind: 'ALL' };
  }
  if (has(rule.team) && user.employeeId && user.companyId) {
    return { kind: 'TEAM', companyId: user.companyId, employeeId: user.employeeId };
  }
  if (user.employeeId) return { kind: 'SELF', employeeId: user.employeeId };
  return { kind: 'NONE' };
}

/** Ubah cakupan menjadi filter Prisma untuk model Employee. */
export function employeeScopeWhere(scope: EmployeeScope): Prisma.EmployeeWhereInput {
  switch (scope.kind) {
    case 'ALL':
      return {};
    case 'COMPANY':
      return { companyId: scope.companyId };
    case 'TEAM':
      return {
        companyId: scope.companyId,
        OR: [
          { id: scope.employeeId },
          { managerId: scope.employeeId },
          { department: { headEmployeeId: scope.employeeId } },
        ],
      };
    case 'SELF':
      return { id: scope.employeeId };
    case 'NONE':
      // UUID nol tidak pernah dipakai → tidak ada baris yang cocok.
      return { id: '00000000-0000-0000-0000-000000000000' };
  }
}

/** Filter untuk tabel yang punya relasi `employee` (absensi, cuti, lembur, dst.). */
export function employeeRelationScopeWhere(scope: EmployeeScope): {
  employee?: Prisma.EmployeeWhereInput;
} {
  return scope.kind === 'ALL' ? {} : { employee: employeeScopeWhere(scope) };
}

/** Lempar 403 bila karyawan tidak berada dalam cakupan pengguna. */
export async function assertEmployeeInScope(
  prisma: { employee: { count(args: { where: Prisma.EmployeeWhereInput }): Promise<number> } },
  scope: EmployeeScope,
  employeeId: string,
): Promise<void> {
  const count = await prisma.employee.count({
    where: { AND: [{ id: employeeId }, employeeScopeWhere(scope)] },
  });
  if (count === 0) {
    throw new ForbiddenException({
      message: 'Anda tidak memiliki akses ke data karyawan ini',
      code: 'OUT_OF_SCOPE',
    });
  }
}
