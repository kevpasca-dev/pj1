import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { dateOnlySchema } from './employees';

export const listAuditLogsQuerySchema = paginationQuerySchema
  .extend({
    companyId: z.string().uuid().optional(),
    actorUserId: z.string().uuid().optional(),
    action: z.string().trim().max(100).optional(),
    entity: z.string().trim().max(50).optional(),
    entityId: z.string().trim().max(64).optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    /** Cari di aksi, entitas, id entitas, email pelaku, atau IP. */
    search: z.string().trim().max(100).optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'Tanggal awal harus sebelum tanggal akhir',
    path: ['to'],
  });
export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

/** Hapus data biometrik diri sendiri: wajib konfirmasi password (aksi tidak bisa dibatalkan). */
export const eraseBiometricsSchema = z.object({
  currentPassword: z.string().min(1, 'Masukkan password Anda').max(200),
});
export type EraseBiometricsInput = z.infer<typeof eraseBiometricsSchema>;
