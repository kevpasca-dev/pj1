import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { LivenessAction } from '../attendance';
import { AttendanceLogType, AttendanceStatus } from '../enums';
import { dateOnlySchema } from './employees';

const uuid = z.string().uuid('ID tidak valid');

/** Batas unggahan frame absen (dikirim sebagai JPEG dari kamera). */
export const ATTENDANCE_FRAME_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ATTENDANCE_FRAME_MAX_BYTES = 2 * 1024 * 1024;
export const ATTENDANCE_FRAMES_MAX = 4;

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalNumber = (schema: z.ZodNumber) =>
  z.preprocess(blankToUndefined, z.coerce.number().pipe(schema).optional());
const formBoolean = z
  .preprocess(blankToUndefined, z.enum(['true', 'false', '1', '0']).optional())
  .transform((v) => v === 'true' || v === '1');

export const idempotencyKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{16,64}$/, 'Kunci idempotensi tidak valid');

export const attendanceChallengeSchema = z.object({
  /** Tujuan tantangan; kiosk memakai jumlah aksi yang sama. */
  purpose: z.enum(['ATTENDANCE', 'KIOSK']).default('ATTENDANCE'),
});
export type AttendanceChallengeInput = z.infer<typeof attendanceChallengeSchema>;

/** Lokasi dari perangkat (field multipart → string). */
export const attendanceLocationFields = {
  latitude: optionalNumber(z.number().min(-90).max(90)),
  longitude: optionalNumber(z.number().min(-180).max(180)),
  accuracy: optionalNumber(z.number().min(0).max(100_000)),
  /** Flag lokasi palsu dari perangkat (bila tersedia, mis. Android). */
  isMocked: formBoolean,
};

const frameLabels = z
  .string()
  .trim()
  .transform((v) => v.split(',').map((s) => s.trim()))
  .pipe(
    z
      .array(z.enum(['NEUTRAL', ...Object.values(LivenessAction)]))
      .min(1)
      .max(ATTENDANCE_FRAMES_MAX),
  );

/** Field multipart `POST /attendance/check-in|check-out` (frame = berkas `frames`). */
export const faceAttendanceSchema = z.object({
  nonce: z.string().trim().min(16).max(128),
  idempotencyKey: idempotencyKeySchema,
  /** Label tiap frame sesuai urutan berkas, mis. `NEUTRAL,TURN_LEFT,BLINK`. */
  frameLabels,
  /** Skor liveness dari klien (0–1) — hanya salah satu sinyal, tidak dipercaya penuh. */
  clientLiveness: optionalNumber(z.number().min(0).max(1)),
  ...attendanceLocationFields,
});
export type FaceAttendanceInput = z.infer<typeof faceAttendanceSchema>;

/** Field multipart `POST /attendance/fallback` (berkas `photo` = selfie). */
export const fallbackAttendanceSchema = z
  .object({
    type: z.enum(Object.values(AttendanceLogType) as [AttendanceLogType, ...AttendanceLogType[]]),
    method: z.enum(['PIN', 'QR']),
    pin: z.preprocess(
      blankToUndefined,
      z
        .string()
        .regex(/^\d{6}$/, 'PIN 6 digit')
        .optional(),
    ),
    qrToken: z.preprocess(blankToUndefined, z.string().trim().min(10).max(200).optional()),
    note: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
    idempotencyKey: idempotencyKeySchema,
    ...attendanceLocationFields,
  })
  .refine((v) => (v.method === 'PIN' ? !!v.pin : !!v.qrToken), {
    message: 'PIN atau kode QR wajib diisi',
    path: ['pin'],
  });
export type FallbackAttendanceInput = z.infer<typeof fallbackAttendanceSchema>;

/** Field multipart `POST /kiosk/identify`. */
export const kioskIdentifySchema = z.object({
  nonce: z.string().trim().min(16).max(128),
  idempotencyKey: idempotencyKeySchema,
  frameLabels,
  clientLiveness: optionalNumber(z.number().min(0).max(1)),
});
export type KioskIdentifyInput = z.infer<typeof kioskIdentifySchema>;

export const setAttendancePinSchema = z
  .object({
    password: z.string().min(1, 'Password wajib diisi').max(128),
    pin: z.string().regex(/^\d{6}$/, 'PIN harus 6 digit angka'),
    confirmPin: z.string(),
  })
  .refine((v) => v.pin === v.confirmPin, {
    message: 'Konfirmasi PIN tidak sama',
    path: ['confirmPin'],
  })
  .refine((v) => !/^(\d)\1{5}$/.test(v.pin) && !['123456', '654321'].includes(v.pin), {
    message: 'PIN terlalu mudah ditebak',
    path: ['pin'],
  });
export type SetAttendancePinInput = z.infer<typeof setAttendancePinSchema>;

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format bulan YYYY-MM');

export const myAttendanceQuerySchema = z.object({
  month: monthSchema.optional(),
  employeeId: uuid.optional(),
});
export type MyAttendanceQuery = z.infer<typeof myAttendanceQuerySchema>;

export const DAILY_ATTENDANCE_FILTER = [
  'all',
  'present',
  'late',
  'absent',
  'not_checked_in',
  'pending_review',
] as const;

export const dailyAttendanceQuerySchema = paginationQuerySchema.extend({
  date: dateOnlySchema.optional(),
  companyId: uuid.optional(),
  departmentId: uuid.optional(),
  filter: z.enum(DAILY_ATTENDANCE_FILTER).default('all'),
  search: z.string().trim().max(100).optional(),
});
export type DailyAttendanceQuery = z.infer<typeof dailyAttendanceQuerySchema>;

export const attendanceReviewQuerySchema = paginationQuerySchema.extend({
  companyId: uuid.optional(),
  status: z.enum(['PENDING_REVIEW', 'all']).default('PENDING_REVIEW'),
});
export type AttendanceReviewQuery = z.infer<typeof attendanceReviewQuerySchema>;

export const reviewAttendanceLogSchema = z.object({
  note: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
});
export const rejectAttendanceLogSchema = z.object({
  note: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(500),
});

const isoDateTime = z.string().datetime({ offset: true, message: 'Waktu tidak valid' });

/** Input manual HR (T-06.15). Waktu dikirim ISO; status opsional (dihitung bila kosong). */
export const manualAttendanceSchema = z
  .object({
    employeeId: uuid,
    workDate: dateOnlySchema,
    checkInAt: isoDateTime.nullable().optional(),
    checkOutAt: isoDateTime.nullable().optional(),
    status: z
      .enum(Object.values(AttendanceStatus) as [AttendanceStatus, ...AttendanceStatus[]])
      .optional(),
    note: z.string().trim().min(3, 'Catatan wajib diisi (min. 3 karakter)').max(500),
  })
  .refine((v) => !v.checkInAt || !v.checkOutAt || v.checkOutAt > v.checkInAt, {
    message: 'Jam pulang harus setelah jam masuk',
    path: ['checkOutAt'],
  })
  .refine((v) => v.status || v.checkInAt, {
    message: 'Isi jam masuk atau pilih status',
    path: ['status'],
  });
export type ManualAttendanceInput = z.infer<typeof manualAttendanceSchema>;
