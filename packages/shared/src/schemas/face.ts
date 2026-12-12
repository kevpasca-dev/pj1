import { z } from 'zod';
import { paginationQuerySchema } from '../api';
import { FacePose, FaceStatus } from '../enums';

const uuid = z.string().uuid('ID tidak valid');

/** Tipe & ukuran foto enrollment yang diterima API (multipart field `photos`). */
export const FACE_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const FACE_PHOTO_MAX_BYTES = 3 * 1024 * 1024;
/** Batas keras jumlah foto per enrollment (batas per perusahaan: pengaturan `face`). */
export const FACE_PHOTOS_HARD_MAX = 10;

export const faceConsentSchema = z.object({
  /** Versi teks yang ditampilkan ke karyawan; harus sama dengan FACE_CONSENT_VERSION. */
  version: z.string().trim().min(1).max(20),
  /** HR mencatat persetujuan atas nama karyawan (enrollment didampingi). */
  employeeId: uuid.optional(),
});
export type FaceConsentInput = z.infer<typeof faceConsentSchema>;

export const revokeFaceConsentQuerySchema = z.object({ employeeId: uuid.optional() });

/**
 * Field teks multipart `POST /face/enroll`. `poses` berisi pose tiap foto (urutan sama
 * dengan field `photos`), dipisah koma: "FRONT,LEFT,RIGHT".
 */
export const enrollFaceSchema = z.object({
  poses: z
    .string()
    .trim()
    .min(1, 'Pose foto wajib diisi')
    .transform((value) => value.split(',').map((p) => p.trim().toUpperCase()))
    .pipe(z.array(z.enum(FacePose)).max(FACE_PHOTOS_HARD_MAX)),
  /** Diisi HR untuk enrollment didampingi. */
  employeeId: uuid.optional(),
});
export type EnrollFaceInput = z.infer<typeof enrollFaceSchema>;

export const FACE_ENROLLMENT_LIST_STATUS = ['PENDING', 'ACTIVE', 'REJECTED', 'all'] as const;

export const listFaceEnrollmentsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(FACE_ENROLLMENT_LIST_STATUS).default('PENDING'),
  companyId: uuid.optional(),
  employeeId: uuid.optional(),
  /** Hanya yang terindikasi duplikat. */
  duplicate: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListFaceEnrollmentsQuery = z.infer<typeof listFaceEnrollmentsQuerySchema>;

export const rejectFaceEnrollmentSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan minimal 3 karakter').max(255),
});
export type RejectFaceEnrollmentInput = z.infer<typeof rejectFaceEnrollmentSchema>;

export const resetFaceSchema = z.object({
  reason: z.string().trim().max(255).optional(),
});

/** Status enrollment yang bisa dipilih di filter HR (tanpa NOT_ENROLLED). */
export const FACE_ENROLLMENT_STATUSES = [
  FaceStatus.PENDING,
  FaceStatus.ACTIVE,
  FaceStatus.REJECTED,
] as const;
