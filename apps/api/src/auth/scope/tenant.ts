import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@hris/database';
import type { AuthUser } from '../auth.types.js';

/**
 * Batas tenant (multi-perusahaan). Pengguna dengan companyId hanya melihat data perusahaannya;
 * Super Admin tanpa perusahaan melihat semua.
 */
export function isCrossCompany(user: AuthUser): boolean {
  return user.companyId === null;
}

/** Filter akun pengguna yang berada di perusahaan yang sama dengan aktor. */
export function userTenantWhere(actor: AuthUser): Prisma.UserWhereInput {
  return isCrossCompany(actor) ? {} : { employee: { companyId: actor.companyId! } };
}

/** Peran yang terlihat: peran sistem + peran khusus milik perusahaan aktor. */
export function roleTenantWhere(actor: AuthUser): Prisma.RoleWhereInput {
  return isCrossCompany(actor)
    ? {}
    : { OR: [{ companyId: null }, { companyId: actor.companyId! }] };
}

/** Pastikan pengguna tidak memberi izin yang tidak ia miliki sendiri (anti eskalasi hak akses). */
export function assertCanGrant(actor: AuthUser, permissions: readonly string[]): void {
  const owned = new Set<string>(actor.permissions);
  const missing = permissions.filter((p) => !owned.has(p));
  if (missing.length > 0) {
    throw new ForbiddenException({
      message: 'Tidak dapat memberikan izin yang tidak Anda miliki',
      code: 'PRIVILEGE_ESCALATION',
      details: { missing },
    });
  }
}
