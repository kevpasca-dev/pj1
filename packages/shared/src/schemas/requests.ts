import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { AttendanceStatus, RequestStatus } from '../enums';
import { ApprovalRequestType } from '../requests';
import { diffDays } from '../time';
import { dateOnlySchema } from './employees';

const uuid = z.string().uuid('ID tidak valid');
const blank = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const formBoolean = z
  .preprocess(blank, z.enum(['true', 'false', '1', '0', 'on']).optional())
  .transform((v) => v === 'true' || v === '1' || v === 'on');
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
/** "HH:MM" jam lokal. */
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:MM');
const decimalHalf = (min: number, max: number) =>
  z.coerce
    .number()
    .min(min)
    .max(max)
    .refine((v) => Number.isInteger(v * 2), 'Gunakan kelipatan 0,5');

// ----------------------------------------------------------------- Jenis cuti (T-07.01)

const leaveStatusSchema = z.enum([
  AttendanceStatus.LEAVE,
  AttendanceStatus.PERMIT,
  AttendanceStatus.SICK,
  AttendanceStatus.BUSINESS_TRIP,
]);

const leaveTypeFields = {
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, 'Kode hanya huruf besar, angka, "-" dan "_" (maks. 20)'),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  attendanceStatus: leaveStatusSchema.default(AttendanceStatus.LEAVE),
  /** Null = tanpa kuota. */
  annualQuota: decimalHalf(0.5, 366).nullable().default(null),
  accrueMonthly: z.boolean().default(false),
  carryOverMax: decimalHalf(0, 366).default(0),
  requiresAttachment: z.boolean().default(false),
  isPaid: z.boolean().default(true),
  allowNegative: z.boolean().default(false),
};

export const createLeaveTypeSchema = z
  .object({ companyId: uuid.optional(), ...leaveTypeFields })
  .refine((v) => v.annualQuota !== null || (!v.accrueMonthly && v.carryOverMax === 0), {
    message: 'Akrual dan carry-over hanya untuk jenis cuti berkuota',
    path: ['annualQuota'],
  });
export type CreateLeaveTypeInput = z.infer<typeof createLeaveTypeSchema>;

export const updateLeaveTypeSchema = z
  .object({
    name: leaveTypeFields.name,
    attendanceStatus: leaveStatusSchema,
    annualQuota: decimalHalf(0.5, 366).nullable(),
    accrueMonthly: z.boolean(),
    carryOverMax: decimalHalf(0, 366),
    requiresAttachment: z.boolean(),
    isPaid: z.boolean(),
    allowNegative: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;

export const companyQuerySchema = z.object({ companyId: uuid.optional() });

// ----------------------------------------------------------------- Saldo cuti (T-07.02, T-07.12)

const yearSchema = z.coerce.number().int().min(2000).max(2100);

export const leaveBalanceQuerySchema = z.object({
  employeeId: uuid.optional(),
  year: yearSchema.optional(),
});
export type LeaveBalanceQuery = z.infer<typeof leaveBalanceQuerySchema>;

export const listLeaveBalancesQuerySchema = paginationQuerySchema.extend({
  companyId: uuid.optional(),
  year: yearSchema.optional(),
  leaveTypeId: uuid.optional(),
  departmentId: uuid.optional(),
});
export type ListLeaveBalancesQuery = z.infer<typeof listLeaveBalancesQuerySchema>;

export const adjustLeaveBalanceSchema = z.object({
  employeeId: uuid,
  leaveTypeId: uuid,
  year: yearSchema,
  /** Positif menambah, negatif mengurangi saldo. */
  delta: z.coerce
    .number()
    .min(-366)
    .max(366)
    .refine((v) => v !== 0 && Number.isInteger(v * 2), 'Gunakan kelipatan 0,5 (bukan 0)'),
  note: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(500),
});
export type AdjustLeaveBalanceInput = z.infer<typeof adjustLeaveBalanceSchema>;

export const generateLeaveBalancesSchema = z.object({
  companyId: uuid.optional(),
  year: yearSchema,
});
export type GenerateLeaveBalancesInput = z.infer<typeof generateLeaveBalancesSchema>;

// ----------------------------------------------------------------- Pengajuan cuti (T-07.03, T-07.04)

const leaveRangeFields = {
  leaveTypeId: uuid,
  startDate: dateOnlySchema,
  endDate: dateOnlySchema,
  halfDay: formBoolean,
};
const leaveRangeRefine = <T extends { startDate: string; endDate: string; halfDay: boolean }>(
  schema: z.ZodType<T>,
) =>
  schema
    .refine((v) => v.endDate >= v.startDate, {
      message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
      path: ['endDate'],
    })
    .refine((v) => !v.halfDay || v.startDate === v.endDate, {
      message: 'Cuti setengah hari hanya untuk satu tanggal',
      path: ['halfDay'],
    })
    .refine((v) => diffDays(v.startDate, v.endDate) < 120, {
      message: 'Rentang cuti maksimal 120 hari',
      path: ['endDate'],
    })
    .refine((v) => v.startDate.slice(0, 4) === v.endDate.slice(0, 4), {
      message: 'Pengajuan lintas tahun dipisah per tahun',
      path: ['endDate'],
    });

/** Multipart: lampiran dikirim sebagai file `attachment`. */
export const createLeaveRequestSchema = leaveRangeRefine(
  z.object({
    ...leaveRangeFields,
    reason: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(1000),
  }),
);
export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;

export const leavePreviewQuerySchema = leaveRangeRefine(z.object(leaveRangeFields));
export type LeavePreviewQuery = z.infer<typeof leavePreviewQuerySchema>;

export const cancelRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan pembatalan minimal 3 karakter').max(500),
});
export type CancelRequestInput = z.infer<typeof cancelRequestSchema>;

const requestStatusSchema = z.enum([
  RequestStatus.PENDING,
  RequestStatus.APPROVED,
  RequestStatus.REJECTED,
  RequestStatus.CANCELLED,
]);

export const listMyRequestsQuerySchema = paginationQuerySchema.extend({
  status: requestStatusSchema.optional(),
  year: yearSchema.optional(),
});
export type ListMyRequestsQuery = z.infer<typeof listMyRequestsQuerySchema>;

export const listRequestsQuerySchema = listMyRequestsQuerySchema.extend({
  companyId: uuid.optional(),
  employeeId: uuid.optional(),
});
export type ListRequestsQuery = z.infer<typeof listRequestsQuerySchema>;

// ----------------------------------------------------------------- Lembur (T-07.06)

export const OVERTIME_MAX_MINUTES = 12 * 60;

export const createOvertimeRequestSchema = z
  .object({
    workDate: dateOnlySchema,
    /** Jam lokal; jam selesai ≤ jam mulai berarti melewati tengah malam. */
    startTime: clock,
    endTime: clock,
    reason: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(1000),
  })
  .refine((v) => v.startTime !== v.endTime, {
    message: 'Jam selesai harus berbeda dari jam mulai',
    path: ['endTime'],
  });
export type CreateOvertimeRequestInput = z.infer<typeof createOvertimeRequestSchema>;

// ----------------------------------------------------------------- Koreksi absensi (T-07.07)

/** Multipart: lampiran opsional sebagai file `attachment`. Jam lokal HH:MM. */
export const createCorrectionSchema = z
  .object({
    workDate: dateOnlySchema,
    checkIn: z.preprocess(blank, clock.optional()),
    checkOut: z.preprocess(blank, clock.optional()),
    /** Check-out melewati tengah malam (shift malam). */
    checkOutNextDay: formBoolean,
    reason: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(1000),
  })
  .refine((v) => v.checkIn || v.checkOut, {
    message: 'Isi jam masuk dan/atau jam pulang yang benar',
    path: ['checkIn'],
  });
export type CreateCorrectionInput = z.infer<typeof createCorrectionSchema>;

// ----------------------------------------------------------------- Persetujuan

export const pendingApprovalsQuerySchema = paginationQuerySchema.extend({
  requestType: z
    .enum([
      ApprovalRequestType.LEAVE,
      ApprovalRequestType.OVERTIME,
      ApprovalRequestType.ATTENDANCE_CORRECTION,
    ])
    .optional(),
});
export type PendingApprovalsQuery = z.infer<typeof pendingApprovalsQuerySchema>;

export const approvalDecisionSchema = z.object({ note: optionalText(500) });
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;

export const rejectApprovalSchema = z.object({
  note: z.string().trim().min(3, 'Alasan penolakan minimal 3 karakter').max(500),
});
export type RejectApprovalInput = z.infer<typeof rejectApprovalSchema>;
