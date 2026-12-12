import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLE_LABEL,
  Role,
} from '@hris/shared';
import type { ExtendedPrismaClient } from './client.js';

export interface SyncRbacOptions {
  /**
   * true: izin peran sistem dikembalikan ke default (dipakai seed).
   * false (default): hanya menambah izin/peran yang belum ada, sehingga perubahan
   * admin pada peran sistem tidak tertimpa saat aplikasi start ulang.
   */
  resetSystemRolePermissions?: boolean;
}

/**
 * Pastikan katalog izin & peran sistem ada di database. Aman dijalankan berulang
 * (dipanggil saat API start, oleh seed, dan oleh test).
 * SUPER_ADMIN selalu mendapat semua izin.
 */
export async function syncPermissionsAndSystemRoles(
  prisma: ExtendedPrismaClient,
  options: SyncRbacOptions = {},
): Promise<Map<Role, string>> {
  for (const key of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key },
      update: { description: PERMISSIONS[key] },
      create: { key, module: key.split(':')[0]!, description: PERMISSIONS[key] },
    });
  }
  const permissionIds = new Map(
    (await prisma.permission.findMany({ select: { id: true, key: true } })).map((p) => [
      p.key,
      p.id,
    ]),
  );

  const roleIds = new Map<Role, string>();
  for (const code of Object.values(Role)) {
    const existing = await prisma.role.findFirst({ where: { code, companyId: null } });
    const role =
      existing ??
      (await prisma.role.create({
        data: { code, name: ROLE_LABEL[code], isSystem: true, companyId: null },
      }));
    roleIds.set(code, role.id);

    const isNew = !existing;
    const mustReset = isNew || options.resetSystemRolePermissions || code === Role.SUPER_ADMIN;
    if (!mustReset) continue;

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({
        data: DEFAULT_ROLE_PERMISSIONS[code].map((key) => ({
          roleId: role.id,
          permissionId: permissionIds.get(key)!,
        })),
      }),
    ]);
  }
  return roleIds;
}
