'use server';

import {
  ATTENDANCE_FRAME_MAX_BYTES,
  ATTENDANCE_FRAME_MIME_TYPES,
  ATTENDANCE_FRAMES_MAX,
  type AttendanceChallenge,
  manualAttendanceSchema,
  rejectAttendanceLogSchema,
  setAttendancePinSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, apiFetchRaw, getSession } from '@/lib/auth/session';
import type { AttendanceSubmitResult, KioskInfo } from '@/lib/hris/types';

export interface AttendanceActionState<T = undefined> {
  ok?: boolean;
  data?: T;
  message?: string;
  error?: string;
  /** Kode alasan dari server (mis. OUTSIDE_AREA) untuk saran di UI. */
  code?: string;
  details?: string[];
}

const uuid = z.string().uuid();

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

function validFiles(files: File[], max: number): string | null {
  if (files.length === 0 || files.length > max) return 'Jumlah foto tidak valid';
  for (const file of files) {
    if (!(ATTENDANCE_FRAME_MIME_TYPES as readonly string[]).includes(file.type)) {
      return 'Format foto harus JPEG, PNG, atau WebP';
    }
    if (file.size > ATTENDANCE_FRAME_MAX_BYTES) return 'Ukuran foto terlalu besar';
  }
  return null;
}

const TEXT_FIELDS = [
  'nonce',
  'idempotencyKey',
  'frameLabels',
  'clientLiveness',
  'latitude',
  'longitude',
  'accuracy',
  'isMocked',
  'type',
  'method',
  'pin',
  'qrToken',
  'note',
] as const;

/** Teruskan multipart ke API; hanya field yang dikenal yang dikirim. */
async function forward(
  path: string,
  formData: FormData,
  fileField: 'frames' | 'photo',
): Promise<AttendanceActionState<AttendanceSubmitResult>> {
  const current = await session();
  const files = formData.getAll(fileField).filter((f): f is File => f instanceof File);
  const invalid = validFiles(files, fileField === 'frames' ? ATTENDANCE_FRAMES_MAX : 1);
  if (invalid) return { error: invalid };
  const body = new FormData();
  for (const key of TEXT_FIELDS) {
    const value = formData.get(key);
    if (typeof value === 'string' && value !== '') body.set(key, value);
  }
  files.forEach((file, i) => body.append(fileField, file, `${fileField}-${i + 1}.jpg`));

  let response: Response;
  try {
    response = await apiFetchRaw(path, { method: 'POST', body }, current);
  } catch {
    return { error: 'Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.' };
  }
  const json = (await response.json().catch(() => null)) as
    | { success: true; data: AttendanceSubmitResult }
    | { success: false; error: { message: string; code?: string; details?: string[] } }
    | null;
  if (!json) return { error: 'Respons server tidak valid' };
  if (!json.success) {
    return { error: json.error.message, code: json.error.code, details: json.error.details };
  }
  refresh();
  return { ok: true, data: json.data, message: json.data.message };
}

export async function attendanceChallengeAction(): Promise<
  AttendanceActionState<AttendanceChallenge>
> {
  const result = await apiFetch<AttendanceChallenge>(
    '/attendance/challenge',
    { method: 'POST', body: { purpose: 'ATTENDANCE' } },
    await session(),
  );
  return result.ok ? { ok: true, data: result.data } : { error: result.error.message };
}

/** Check-in / check-out wajah: frames[] + frameLabels + nonce + lokasi. */
export async function faceAttendanceAction(type: 'IN' | 'OUT', formData: FormData) {
  return forward(
    type === 'IN' ? '/attendance/check-in' : '/attendance/check-out',
    formData,
    'frames',
  );
}

/** Absen cadangan PIN/QR + selfie → menunggu review. */
export async function fallbackAttendanceAction(formData: FormData) {
  return forward('/attendance/fallback', formData, 'photo');
}

export async function setAttendancePinAction(
  _prev: AttendanceActionState,
  formData: FormData,
): Promise<AttendanceActionState> {
  const parsed = setAttendancePinSchema.safeParse({
    password: formData.get('password'),
    pin: formData.get('pin'),
    confirmPin: formData.get('confirmPin'),
  });
  if (!parsed.success) {
    return { error: 'Periksa kembali isian', details: parsed.error.issues.map((i) => i.message) };
  }
  const result = await apiFetch(
    '/attendance/pin',
    { method: 'PUT', body: parsed.data },
    await session(),
  );
  if (!result.ok)
    return { error: result.error.message, details: result.error.details as string[] | undefined };
  return { ok: true, message: 'PIN absen tersimpan.' };
}

// ------------------------------------------------------------------ review & manual (HR/atasan)

export async function approveAttendanceLogAction(id: string, note?: string) {
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' } as AttendanceActionState;
  const result = await apiFetch(
    `/attendance/logs/${id}/approve`,
    { method: 'POST', body: note ? { note } : {} },
    await session(),
  );
  if (!result.ok) return { error: result.error.message } as AttendanceActionState;
  refresh();
  return { ok: true, message: 'Absen disetujui.' } as AttendanceActionState;
}

export async function rejectAttendanceLogAction(id: string, note: string) {
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' } as AttendanceActionState;
  const parsed = rejectAttendanceLogSchema.safeParse({ note });
  if (!parsed.success)
    return { error: 'Alasan penolakan minimal 3 karakter' } as AttendanceActionState;
  const result = await apiFetch(
    `/attendance/logs/${id}/reject`,
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message } as AttendanceActionState;
  refresh();
  return { ok: true, message: 'Absen ditolak.' } as AttendanceActionState;
}

/** "2026-12-12" + "08:00" (waktu lokal WIB) → ISO dengan offset. */
function localDateTime(date: string, time: FormDataEntryValue | null) {
  return typeof time === 'string' && /^\d{2}:\d{2}$/.test(time)
    ? `${date}T${time}:00+07:00`
    : undefined;
}

export async function manualAttendanceAction(
  _prev: AttendanceActionState,
  formData: FormData,
): Promise<AttendanceActionState> {
  const workDate = String(formData.get('workDate') ?? '');
  const status = formData.get('status');
  const parsed = manualAttendanceSchema.safeParse({
    employeeId: formData.get('employeeId'),
    workDate,
    checkInAt: localDateTime(workDate, formData.get('checkIn')),
    checkOutAt: localDateTime(workDate, formData.get('checkOut')),
    status: typeof status === 'string' && status ? status : undefined,
    note: formData.get('note'),
  });
  if (!parsed.success) {
    return { error: 'Periksa kembali isian', details: parsed.error.issues.map((i) => i.message) };
  }
  const result = await apiFetch(
    '/attendance/manual',
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok)
    return { error: result.error.message, details: result.error.details as string[] | undefined };
  refresh();
  return { ok: true, message: 'Absensi manual tersimpan.' };
}

// ------------------------------------------------------------------ kiosk

export async function kioskInfoAction(): Promise<AttendanceActionState<KioskInfo>> {
  const result = await apiFetch<KioskInfo>('/kiosk/me', {}, await session());
  return result.ok ? { ok: true, data: result.data } : { error: result.error.message };
}

export async function kioskChallengeAction(): Promise<AttendanceActionState<AttendanceChallenge>> {
  const result = await apiFetch<AttendanceChallenge>(
    '/kiosk/challenge',
    { method: 'POST' },
    await session(),
  );
  return result.ok ? { ok: true, data: result.data } : { error: result.error.message };
}

export async function kioskQrAction(): Promise<
  AttendanceActionState<{ token: string; expiresAt: string; rotateSec: number }>
> {
  const result = await apiFetch<{ token: string; expiresAt: string; rotateSec: number }>(
    '/kiosk/qr',
    {},
    await session(),
  );
  return result.ok ? { ok: true, data: result.data } : { error: result.error.message };
}

export async function kioskIdentifyAction(formData: FormData) {
  const result = await forward('/kiosk/identify', formData, 'frames');
  // Kiosk tidak perlu me-refresh halaman server.
  return result;
}
