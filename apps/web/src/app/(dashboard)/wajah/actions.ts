'use server';

import {
  FACE_CONSENT_VERSION,
  FACE_PHOTO_MAX_BYTES,
  FACE_PHOTO_MIME_TYPES,
  FACE_PHOTOS_HARD_MAX,
  FacePose,
  rejectFaceEnrollmentSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, apiFetchRaw, getSession } from '@/lib/auth/session';
import type { FaceEnrollResult } from '@/lib/hris/types';

export interface FaceActionState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** Rincian per foto dari server, mis. "photos.1: Kiri — Wajah terlalu gelap". */
  details?: string[];
}

const uuid = z.string().uuid();
const POSES = new Set<string>(Object.values(FacePose));

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

function optionalEmployeeId(value: unknown): string | undefined | false {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' && uuid.safeParse(value).success ? value : false;
}

/** Setujui teks persetujuan biometrik (untuk diri sendiri atau dicatat HR atas nama karyawan). */
export async function giveFaceConsentAction(employeeId?: string): Promise<FaceActionState> {
  const current = await session();
  const target = optionalEmployeeId(employeeId);
  if (target === false) return { error: 'ID karyawan tidak valid' };
  const result = await apiFetch(
    '/face/consent',
    { method: 'POST', body: { version: FACE_CONSENT_VERSION, employeeId: target } },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Persetujuan tersimpan.' };
}

/** Tarik persetujuan: seluruh data wajah dihapus permanen. */
export async function revokeFaceConsentAction(employeeId?: string): Promise<FaceActionState> {
  const current = await session();
  const target = optionalEmployeeId(employeeId);
  if (target === false) return { error: 'ID karyawan tidak valid' };
  const result = await apiFetch(
    `/face/consent${target ? `?employeeId=${target}` : ''}`,
    { method: 'DELETE' },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Persetujuan ditarik dan data wajah dihapus.' };
}

/** Kirim foto wizard (multipart) ke API `POST /face/enroll`. */
export async function enrollFaceAction(formData: FormData): Promise<FaceActionState> {
  const current = await session();
  const target = optionalEmployeeId(formData.get('employeeId'));
  if (target === false) return { error: 'ID karyawan tidak valid' };
  const poses = String(formData.get('poses') ?? '')
    .split(',')
    .map((p) => p.trim());
  const photos = formData.getAll('photos').filter((p): p is File => p instanceof File);
  if (photos.length === 0 || photos.length > FACE_PHOTOS_HARD_MAX) {
    return { error: 'Jumlah foto tidak valid' };
  }
  if (poses.length !== photos.length || poses.some((p) => !POSES.has(p))) {
    return { error: 'Data pose tidak valid' };
  }
  for (const photo of photos) {
    if (!(FACE_PHOTO_MIME_TYPES as readonly string[]).includes(photo.type)) {
      return { error: 'Format foto harus JPEG, PNG, atau WebP' };
    }
    if (photo.size > FACE_PHOTO_MAX_BYTES) return { error: 'Ukuran foto terlalu besar' };
  }

  const body = new FormData();
  body.set('poses', poses.join(','));
  if (target) body.set('employeeId', target);
  photos.forEach((photo, i) => body.append('photos', photo, `wajah-${i + 1}.jpg`));

  let response: Response;
  try {
    response = await apiFetchRaw('/face/enroll', { method: 'POST', body }, current);
  } catch {
    return { error: 'Server tidak dapat dihubungi. Coba lagi beberapa saat.' };
  }
  const json = (await response.json().catch(() => null)) as
    | { success: true; data: FaceEnrollResult }
    | { success: false; error: { message: string; details?: string[] } }
    | null;
  if (!json) return { error: 'Respons server tidak valid' };
  if (!json.success) return { error: json.error.message, details: json.error.details };
  refresh();
  return { ok: true, message: json.data.message };
}

export async function approveFaceEnrollmentAction(id: string): Promise<FaceActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const result = await apiFetch(`/face/enrollments/${id}/approve`, { method: 'POST' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Pendaftaran wajah disetujui.' };
}

export async function rejectFaceEnrollmentAction(
  id: string,
  reason: string,
): Promise<FaceActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const parsed = rejectFaceEnrollmentSchema.safeParse({ reason: reason.trim() });
  if (!parsed.success) return { error: 'Alasan penolakan wajib diisi (3–255 karakter)' };
  const result = await apiFetch(
    `/face/enrollments/${id}/reject`,
    { method: 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Pendaftaran wajah ditolak.' };
}

/** Reset wajah karyawan oleh HR (template dihapus, perlu daftar ulang). */
export async function resetEmployeeFaceAction(employeeId: string): Promise<FaceActionState> {
  const current = await session();
  if (!uuid.safeParse(employeeId).success) return { error: 'ID karyawan tidak valid' };
  const result = await apiFetch(`/employees/${employeeId}/face`, { method: 'DELETE' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Data wajah direset. Karyawan perlu mendaftar ulang.' };
}
