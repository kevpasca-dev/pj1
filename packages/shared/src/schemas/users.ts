import { z } from 'zod';
import { ALL_PERMISSIONS, type Permission } from '../permissions';
import { paginationQuerySchema } from '../api';

const uuid = z.string().uuid('ID tidak valid');

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email('Format email tidak valid').max(120),
  roleId: uuid,
  employeeId: uuid.optional(),
  /** Akun kiosk: ditautkan ke lokasi kerja, bukan karyawan. */
  kioskLocationId: uuid.optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    roleId: uuid.optional(),
    isActive: z.boolean().optional(),
    employeeId: uuid.nullable().optional(),
    kioskLocationId: uuid.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listUsersQuerySchema = paginationQuerySchema.extend({
  roleId: uuid.optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

const permissionKey = z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]]);

export const createRoleSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Kode hanya huruf besar, angka, dan garis bawah'),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional(),
  permissions: z.array(permissionKey).max(ALL_PERMISSIONS.length),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = createRoleSchema.omit({ code: true }).partial();
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const updateDeviceSchema = z.object({
  isTrusted: z.boolean(),
});
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;

export const idParamSchema = z.object({ id: uuid });

export const listDevicesQuerySchema = paginationQuerySchema.extend({
  employeeId: uuid.optional(),
  isTrusted: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ListDevicesQuery = z.infer<typeof listDevicesQuerySchema>;
