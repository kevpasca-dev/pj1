import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { diffDays } from '../time';
import { APPROVAL_FLOW_MAX_STEPS, BULK_APPROVAL_MAX, DELEGATION_MAX_DAYS } from '../notifications';
import { dateOnlySchema } from './employees';

const uuid = z.string().uuid('ID tidak valid');
const blank = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

// ----------------------------------------------------------------- notifikasi (T-08.03, T-08.07)

export const listNotificationsQuerySchema = paginationQuerySchema.extend({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const notificationPreferencesSchema = z.object({
  emailNotifications: z.boolean(),
});
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

// ----------------------------------------------------------------- Web Push (T-08.08)

export const pushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .url('Endpoint tidak valid')
    .max(1000)
    .refine((v) => v.startsWith('https://'), 'Endpoint push harus HTTPS'),
  keys: z.object({
    p256dh: z.string().min(16).max(200),
    auth: z.string().min(8).max(100),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>;

// ----------------------------------------------------------------- aksi massal (T-08.06)

export const bulkApprovalSchema = z
  .object({
    ids: z
      .array(uuid)
      .min(1, 'Pilih minimal satu pengajuan')
      .max(BULK_APPROVAL_MAX, `Maksimal ${BULK_APPROVAL_MAX} pengajuan sekaligus`),
    decision: z.enum(['APPROVED', 'REJECTED']),
    note: z.preprocess(blank, z.string().trim().max(500).optional()),
  })
  .refine((v) => v.decision === 'APPROVED' || (v.note?.length ?? 0) >= 3, {
    message: 'Alasan penolakan minimal 3 karakter',
    path: ['note'],
  });
export type BulkApprovalInput = z.infer<typeof bulkApprovalSchema>;

// ----------------------------------------------------------------- alur persetujuan (T-08.01)

export const CONFIGURABLE_REQUEST_TYPES = ['LEAVE', 'OVERTIME', 'ATTENDANCE_CORRECTION'] as const;
export const configurableRequestTypeSchema = z.enum(CONFIGURABLE_REQUEST_TYPES);

export const approvalFlowStepSchema = z
  .object({
    approverType: z.enum(['DIRECT_MANAGER', 'DEPARTMENT_HEAD', 'ROLE']),
    roleId: z.preprocess(blank, uuid.nullable().optional()),
  })
  .refine((s) => s.approverType !== 'ROLE' || !!s.roleId, {
    message: 'Pilih peran untuk langkah berbasis peran',
    path: ['roleId'],
  });

export const saveApprovalFlowSchema = z.object({
  companyId: uuid.optional(),
  name: z.string().trim().min(3, 'Nama minimal 3 karakter').max(100),
  isActive: z.boolean().default(true),
  steps: z
    .array(approvalFlowStepSchema)
    .min(1, 'Minimal satu langkah')
    .max(APPROVAL_FLOW_MAX_STEPS, `Maksimal ${APPROVAL_FLOW_MAX_STEPS} langkah`),
});
export type SaveApprovalFlowInput = z.infer<typeof saveApprovalFlowSchema>;

// ----------------------------------------------------------------- delegasi (T-08.02)

export const createDelegationSchema = z
  .object({
    /** Kosong = diri sendiri; HR boleh mengisi penyetuju lain di perusahaannya. */
    delegatorId: z.preprocess(blank, uuid.optional()),
    delegateId: uuid,
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    reason: z.preprocess(blank, z.string().trim().max(500).optional()),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
    path: ['endDate'],
  })
  .refine((v) => diffDays(v.endDate, v.startDate) < DELEGATION_MAX_DAYS, {
    message: `Delegasi maksimal ${DELEGATION_MAX_DAYS} hari`,
    path: ['endDate'],
  })
  .refine((v) => !v.delegatorId || v.delegatorId !== v.delegateId, {
    message: 'Tidak dapat mendelegasikan ke diri sendiri',
    path: ['delegateId'],
  });
export type CreateDelegationInput = z.infer<typeof createDelegationSchema>;

export const listDelegationsQuerySchema = z.object({
  scope: z.enum(['mine', 'company']).default('mine'),
  includePast: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export type ListDelegationsQuery = z.infer<typeof listDelegationsQuerySchema>;

export const delegateCandidatesQuerySchema = z.object({
  search: z.preprocess(blank, z.string().trim().max(100).optional()),
});
