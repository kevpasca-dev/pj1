import type { Permission } from '@hris/shared';

/** Pengguna terautentikasi yang dipasang di `request.user` oleh JwtAuthGuard. */
export interface AuthUser {
  id: string;
  email: string;
  /** Kode peran, mis. HR_ADMIN. */
  role: string;
  permissions: readonly Permission[];
  employeeId: string | null;
  /** Null untuk Super Admin tanpa data karyawan (akses lintas perusahaan). */
  companyId: string | null;
  deviceId: string | null;
}

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

export function hasPermission(user: AuthUser, permission: Permission): boolean {
  return user.permissions.includes(permission);
}
