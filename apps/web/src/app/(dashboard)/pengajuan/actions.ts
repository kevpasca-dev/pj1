'use server';

import {
  adjustLeaveBalanceSchema,
  cancelRequestSchema,
  createCorrectionSchema,
  createLeaveRequestSchema,
  createLeaveTypeSchema,
  createOvertimeRequestSchema,
  leavePreviewQuerySchema,
  rejectApprovalSchema,
  REQUEST_ATTACHMENT_MAX_BYTES,
  REQUEST_ATTACHMENT_MIME_TYPES,
  updateLeaveTypeSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, apiFetchRaw, getSession } from '@/lib/auth/session';
import type { LeavePreview, RequestKind } from '@/lib/hris/types';

export interface RequestActionState<T = undefined> {
  ok?: boolean;
  data?: T;
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

const uuid = z.string().uuid();

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function invalid(error: z.ZodError): RequestActionState<never> {
  return {
    error: 'Periksa kembali isian Anda.',
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[] | undefined>,
  };
}

/** File lampiran opsional dari form (kosong → null). */
function attachmentFrom(formData: FormData): File | null | string {
  const file = formData.get('attachment');
  if (!(file instanceof File) || file.size === 0) return null;
  if (!(REQUEST_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'Lampiran harus berupa PDF, JPG, atau PNG';
  }
  if (file.size > REQUEST_ATTACHMENT_MAX_BYTES) return 'Ukuran lampiran maksimal 5 MB';
  return file;
}

/** Kirim multipart ke API (field teks + lampiran opsional). */
async function postMultipart<T>(
  path: string,
  fields: Record<string, string | boolean | undefined>,
  file: File | null,
): Promise<RequestActionState<T>> {
  const current = await session();
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== '') body.set(key, String(value));
  }
  if (file) body.set('attachment', file, file.name || 'lampiran');
  let response: Response;
  try {
    response = await apiFetchRaw(path, { method: 'POST', body }, current);
  } catch {
    return { error: 'Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.' };
  }
  const json = (await response.json().catch(() => null)) as
    | { success: true; data: T }
    | { success: false; error: { message: string; code?: string } }
    | null;
  if (!json) {
    return {
      error:
        response.status === 413 ? 'Ukuran lampiran terlalu besar' : 'Respons server tidak valid',
    };
  }
  if (!json.success) return { error: json.error.message };
  return { ok: true, data: json.data };
}

// ----------------------------------------------------------------- cuti (T-07.08)

export async function previewLeaveAction(input: {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  halfDay: boolean;
}): Promise<RequestActionState<LeavePreview>> {
  const parsed = leavePreviewQuerySchema.safeParse({ ...input, halfDay: String(input.halfDay) });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Isian tidak valid' };
  const query = new URLSearchParams({
    leaveTypeId: parsed.data.leaveTypeId,
    startDate: parsed.data.startDate,
    endDate: parsed.data.endDate,
    halfDay: String(parsed.data.halfDay),
  });
  const result = await apiFetch<LeavePreview>(
    `/leave-requests/preview?${query}`,
    {},
    await session(),
  );
  return result.ok ? { ok: true, data: result.data } : { error: result.error.message };
}

export async function createLeaveAction(
  _prev: RequestActionState | null,
  formData: FormData,
): Promise<RequestActionState> {
  const fields = {
    leaveTypeId: text(formData, 'leaveTypeId'),
    startDate: text(formData, 'startDate'),
    endDate: text(formData, 'endDate') || text(formData, 'startDate'),
    halfDay: formData.get('halfDay') === 'on' ? 'true' : 'false',
    reason: text(formData, 'reason'),
  };
  const parsed = createLeaveRequestSchema.safeParse(fields);
  if (!parsed.success) return invalid(parsed.error);
  const file = attachmentFrom(formData);
  if (typeof file === 'string') return { error: file, fieldErrors: { attachment: [file] } };
  const result = await postMultipart('/leave-requests', fields, file);
  if (!result.ok) return { error: result.error };
  redirect('/pengajuan?tab=cuti&status=baru');
}

// ----------------------------------------------------------------- lembur (T-07.09)

export async function createOvertimeAction(
  _prev: RequestActionState | null,
  formData: FormData,
): Promise<RequestActionState> {
  const parsed = createOvertimeRequestSchema.safeParse({
    workDate: text(formData, 'workDate'),
    startTime: text(formData, 'startTime'),
    endTime: text(formData, 'endTime'),
    reason: text(formData, 'reason'),
  });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    '/overtime-requests',
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  redirect('/pengajuan?tab=lembur&status=baru');
}

// ----------------------------------------------------------------- koreksi (T-07.10)

export async function createCorrectionAction(
  _prev: RequestActionState | null,
  formData: FormData,
): Promise<RequestActionState> {
  const fields = {
    workDate: text(formData, 'workDate'),
    checkIn: text(formData, 'checkIn'),
    checkOut: text(formData, 'checkOut'),
    checkOutNextDay: formData.get('checkOutNextDay') === 'on' ? 'true' : 'false',
    reason: text(formData, 'reason'),
  };
  const parsed = createCorrectionSchema.safeParse(fields);
  if (!parsed.success) return invalid(parsed.error);
  const file = attachmentFrom(formData);
  if (typeof file === 'string') return { error: file, fieldErrors: { attachment: [file] } };
  const result = await postMultipart('/attendance-corrections', fields, file);
  if (!result.ok) return { error: result.error };
  redirect('/pengajuan?tab=koreksi&status=baru');
}

// ----------------------------------------------------------------- batal (T-07.04)

const CANCEL_PATH: Record<RequestKind, string> = {
  LEAVE: '/leave-requests',
  OVERTIME: '/overtime-requests',
  ATTENDANCE_CORRECTION: '/attendance-corrections',
};

export async function cancelRequestAction(
  kind: RequestKind,
  id: string,
  reason: string,
): Promise<RequestActionState> {
  if (!uuid.safeParse(id).success || !(kind in CANCEL_PATH)) return { error: 'Data tidak valid' };
  let body: { reason?: string } = {};
  if (kind !== 'ATTENDANCE_CORRECTION') {
    const parsed = cancelRequestSchema.safeParse({ reason });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Alasan tidak valid' };
    body = parsed.data;
  }
  const result = await apiFetch(
    `${CANCEL_PATH[kind]}/${id}/cancel`,
    { method: 'POST', body },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Pengajuan dibatalkan.' };
}

// ----------------------------------------------------------------- persetujuan

export async function decideApprovalAction(
  id: string,
  decision: 'approve' | 'reject',
  note: string,
): Promise<RequestActionState<{ outcome: string }>> {
  if (!uuid.safeParse(id).success) return { error: 'Data tidak valid' };
  if (decision === 'reject') {
    const parsed = rejectApprovalSchema.safeParse({ note });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Alasan wajib diisi' };
  }
  const result = await apiFetch<{ outcome: string }>(
    `/approvals/${id}/${decision}`,
    { method: 'POST', body: note.trim() ? { note: note.trim() } : {} },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  const message =
    result.data.outcome === 'STEP_APPROVED'
      ? 'Disetujui; diteruskan ke penyetuju berikutnya.'
      : result.data.outcome === 'APPROVED'
        ? 'Pengajuan disetujui.'
        : 'Pengajuan ditolak.';
  return { ok: true, data: result.data, message };
}

// ----------------------------------------------------------------- HR: jenis cuti & saldo (T-07.12)

export async function saveLeaveTypeAction(
  _prev: RequestActionState | null,
  formData: FormData,
): Promise<RequestActionState> {
  const id = text(formData, 'id');
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const quotaText = text(formData, 'annualQuota');
  const input = {
    name: text(formData, 'name'),
    attendanceStatus: text(formData, 'attendanceStatus') || undefined,
    annualQuota: quotaText === '' ? null : Number(quotaText.replace(',', '.')),
    accrueMonthly: formData.get('accrueMonthly') === 'on',
    carryOverMax: Number((text(formData, 'carryOverMax') || '0').replace(',', '.')),
    requiresAttachment: formData.get('requiresAttachment') === 'on',
    isPaid: formData.get('isPaid') === 'on',
    allowNegative: formData.get('allowNegative') === 'on',
  };
  const parsed = id
    ? updateLeaveTypeSchema.safeParse(input)
    : createLeaveTypeSchema.safeParse({
        ...input,
        code: text(formData, 'code'),
        companyId: text(formData, 'companyId') || undefined,
      });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    id ? `/leave-types/${id}` : '/leave-types',
    { method: id ? 'PATCH' : 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) {
    return {
      error: result.error.message,
      fieldErrors:
        result.error.code === 'LEAVE_TYPE_CODE_TAKEN'
          ? { code: [result.error.message] }
          : undefined,
    };
  }
  refresh();
  return { ok: true, message: id ? 'Jenis cuti diperbarui.' : 'Jenis cuti ditambahkan.' };
}

export async function deleteLeaveTypeAction(id: string): Promise<RequestActionState> {
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const result = await apiFetch(`/leave-types/${id}`, { method: 'DELETE' }, await session());
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Jenis cuti dihapus.' };
}

export async function adjustBalanceAction(
  _prev: RequestActionState | null,
  formData: FormData,
): Promise<RequestActionState> {
  const parsed = adjustLeaveBalanceSchema.safeParse({
    employeeId: text(formData, 'employeeId'),
    leaveTypeId: text(formData, 'leaveTypeId'),
    year: text(formData, 'year'),
    delta: text(formData, 'delta').replace(',', '.'),
    note: text(formData, 'note'),
  });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    '/leave-balances/adjust',
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Saldo disesuaikan.' };
}

export async function generateBalancesAction(
  year: number,
  companyId?: string,
): Promise<RequestActionState> {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { error: 'Tahun tidak valid' };
  if (companyId && !uuid.safeParse(companyId).success) return { error: 'Perusahaan tidak valid' };
  const result = await apiFetch<{ created: number; updated: number; employees: number }>(
    '/leave-balances/generate',
    { method: 'POST', body: { year, companyId } },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return {
    ok: true,
    message: `Saldo ${year}: ${result.data.created} dibuat, ${result.data.updated} diperbarui (${result.data.employees} karyawan).`,
  };
}
