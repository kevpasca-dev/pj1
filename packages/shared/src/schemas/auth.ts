import { z } from 'zod';
import type { Role } from '../enums';
import type { Permission } from '../permissions';

export const passwordSchema = z
  .string()
  .min(8, 'Password minimal 8 karakter')
  .max(128, 'Password maksimal 128 karakter')
  .regex(/[a-z]/, 'Harus mengandung huruf kecil')
  .regex(/[A-Z]/, 'Harus mengandung huruf besar')
  .regex(/[0-9]/, 'Harus mengandung angka');

/** Informasi perangkat untuk device binding (T-02.12). */
export const deviceInfoSchema = z.object({
  /** Hash sidik jari perangkat yang dibuat di klien (mis. SHA-256 dari ID acak di localStorage). */
  fingerprint: z.string().trim().min(16).max(128),
  name: z.string().trim().min(1).max(100),
});
export type DeviceInfo = z.infer<typeof deviceInfoSchema>;

/** Login dengan email atau NIK (nomor induk karyawan). */
export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Email atau NIK wajib diisi').max(120),
  // Saat login password tidak divalidasi kekuatannya (cukup tidak kosong).
  password: z.string().min(1, 'Password wajib diisi').max(128),
  device: deviceInfoSchema.optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Format email tidak valid').max(120),
});
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Pengguna yang sedang login, dikirim API ke frontend. */
export interface SessionUser {
  id: string;
  email: string;
  role: Role | string;
  roleName: string;
  permissions: Permission[];
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
    companyId: string;
  } | null;
}

export interface AuthTokens {
  accessToken: string;
  /** ISO 8601 */
  accessTokenExpiresAt: string;
  refreshToken: string;
  /** ISO 8601 */
  refreshTokenExpiresAt: string;
}

export interface LoginResponse extends AuthTokens {
  user: SessionUser;
  /** Perangkat yang dipakai login (null bila klien tidak mengirim info perangkat). */
  device: { id: string; isTrusted: boolean } | null;
}

/** Klaim di dalam access token JWT. */
export interface AccessTokenClaims {
  sub: string;
  email: string;
  role: string;
  perms: Permission[];
  /** employeeId */
  emp: string | null;
  /** companyId */
  cmp: string | null;
  /** deviceId (device binding) */
  did: string | null;
  iat: number;
  exp: number;
}
