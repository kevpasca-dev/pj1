/** Jenis notifikasi dalam aplikasi (T-08.03). */
export const NotificationType = {
  APPROVAL_REQUESTED: 'APPROVAL_REQUESTED',
  REQUEST_APPROVED: 'REQUEST_APPROVED',
  REQUEST_REJECTED: 'REQUEST_REJECTED',
  REQUEST_STEP_APPROVED: 'REQUEST_STEP_APPROVED',
  DELEGATION_ASSIGNED: 'DELEGATION_ASSIGNED',
  FACE_REVIEW_REQUESTED: 'FACE_REVIEW_REQUESTED',
  FACE_APPROVED: 'FACE_APPROVED',
  FACE_REJECTED: 'FACE_REJECTED',
  ATTENDANCE_REVIEW_REQUESTED: 'ATTENDANCE_REVIEW_REQUESTED',
  ATTENDANCE_APPROVED: 'ATTENDANCE_APPROVED',
  ATTENDANCE_REJECTED: 'ATTENDANCE_REJECTED',
  CHECK_IN_REMINDER: 'CHECK_IN_REMINDER',
  CHECK_OUT_REMINDER: 'CHECK_OUT_REMINDER',
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

/** Jenis yang juga dikirim lewat email (pengingat cukup in-app + push). */
export const EMAIL_NOTIFICATION_TYPES: readonly NotificationType[] = [
  NotificationType.APPROVAL_REQUESTED,
  NotificationType.REQUEST_APPROVED,
  NotificationType.REQUEST_REJECTED,
  NotificationType.DELEGATION_ASSIGNED,
  NotificationType.FACE_REVIEW_REQUESTED,
  NotificationType.FACE_APPROVED,
  NotificationType.FACE_REJECTED,
  NotificationType.ATTENDANCE_REJECTED,
];

/** Maks. pengajuan per aksi massal di inbox (T-08.06). */
export const BULK_APPROVAL_MAX = 50;
/** Maks. langkah per alur persetujuan. */
export const APPROVAL_FLOW_MAX_STEPS = 5;
/** Delegasi maks. sekian hari. */
export const DELEGATION_MAX_DAYS = 90;
