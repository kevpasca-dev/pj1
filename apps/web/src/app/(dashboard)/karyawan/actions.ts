'use server';

import {
  type DocumentUploadTicket,
  type ImportJobStatus,
  confirmDocumentUploadSchema,
  createEmployeeSchema,
  requestDocumentUploadSchema,
  updateEmployeeSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, apiFetchRaw, getSession } from '@/lib/auth/session';
import type { EmployeeDetail, EmployeeDocument } from '@/lib/hris/types';

export interface ActionState {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: Record<string, string>;
}

const NULLABLE_FIELDS = [
  'email',
  'phone',
  'birthDate',
  'gender',
  'address',
  'departmentId',
  'positionId',
  'managerId',
  'workLocationId',
] as const;

function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string' && !key.startsWith('$')) values[key] = value;
  }
  return values;
}

function employeeInput(values: Record<string, string>) {
  return {
    ...values,
    allowRemote: values.allowRemote === 'on',
    createAccount: values.createAccount === 'on',
    roleId: values.roleId || undefined,
    companyId: values.companyId || undefined,
  };
}

async function sessionOrError() {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}

/** Field dengan kode error API yang jelas dipetakan ke input terkait. */
function apiFieldErrors(code: string, message: string): ActionState['fieldErrors'] {
  if (code === 'EMPLOYEE_EXISTS')
    return message.includes('Email') ? { email: [message] } : { employeeNo: [message] };
  if (code === 'USER_EXISTS') return { email: [message] };
  if (code === 'MANAGER_CYCLE') return { managerId: [message] };
  return undefined;
}

export async function createEmployeeAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  const session = await sessionOrError();
  const values = formValues(formData);
  const parsed = createEmployeeSchema.safeParse(employeeInput(values));
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
      values,
    };
  }
  const result = await apiFetch<EmployeeDetail & { inviteSent?: boolean }>(
    '/employees',
    { method: 'POST', body: parsed.data },
    session,
  );
  if (!result.ok) {
    return {
      error: result.error.message,
      fieldErrors: apiFieldErrors(result.error.code, result.error.message),
      values,
    };
  }
  redirect(
    `/karyawan/${result.data.id}?dibuat=1${result.data.inviteSent === false ? '&undangan=gagal' : ''}`,
  );
}

export async function updateEmployeeAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  const session = await sessionOrError();
  const values = formValues(formData);
  const id = z.string().uuid().safeParse(values.id);
  if (!id.success) return { error: 'ID karyawan tidak valid' };

  const input: Record<string, unknown> = employeeInput(values);
  for (const key of ['createAccount', 'roleId', 'companyId', 'id']) delete input[key];
  const parsed = updateEmployeeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
      values,
    };
  }
  // Isian kosong pada form ubah berarti "hapus nilai".
  const body: Record<string, unknown> = { ...parsed.data };
  for (const key of NULLABLE_FIELDS) {
    if (key in values && body[key] === undefined) body[key] = null;
  }
  const result = await apiFetch<EmployeeDetail>(
    `/employees/${id.data}`,
    { method: 'PATCH', body },
    session,
  );
  if (!result.ok) {
    return {
      error: result.error.message,
      fieldErrors: apiFieldErrors(result.error.code, result.error.message),
      values,
    };
  }
  redirect(`/karyawan/${id.data}?disimpan=1`);
}

export async function setEmployeeActiveAction(id: string, active: boolean): Promise<ActionState> {
  const session = await sessionOrError();
  if (!z.string().uuid().safeParse(id).success) return { error: 'ID karyawan tidak valid' };
  const result = await apiFetch<EmployeeDetail & { summary?: Record<string, number | boolean> }>(
    `/employees/${id}/${active ? 'reactivate' : 'deactivate'}`,
    { method: 'POST' },
    session,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  if (active)
    return {
      success:
        'Data karyawan diaktifkan kembali. Akun login tetap nonaktif sampai diaktifkan di menu Pengguna.',
    };
  const s = result.data.summary ?? {};
  return {
    success: `Karyawan dinonaktifkan. ${s.accountDisabled ? 'Akses login dicabut. ' : ''}${s.faceTemplatesDeleted ?? 0} data wajah dihapus, ${s.devicesRemoved ?? 0} perangkat dilepas, ${s.subordinatesReassigned ?? 0} bawahan dialihkan.`,
  };
}

// --------------------------------------------------------------------- dokumen

export async function requestDocumentUploadAction(
  employeeId: string,
  input: unknown,
): Promise<{ ok: true; ticket: DocumentUploadTicket } | { ok: false; error: string }> {
  const session = await sessionOrError();
  const parsed = requestDocumentUploadSchema.safeParse(input);
  if (!parsed.success || !z.string().uuid().safeParse(employeeId).success) {
    return { ok: false, error: parsed.error?.issues[0]?.message ?? 'Data tidak valid' };
  }
  const result = await apiFetch<DocumentUploadTicket>(
    `/employees/${employeeId}/documents/upload-url`,
    { method: 'POST', body: parsed.data },
    session,
  );
  return result.ok ? { ok: true, ticket: result.data } : { ok: false, error: result.error.message };
}

export async function confirmDocumentUploadAction(
  employeeId: string,
  uploadId: string,
): Promise<{ ok: true; document: EmployeeDocument } | { ok: false; error: string }> {
  const session = await sessionOrError();
  const parsed = confirmDocumentUploadSchema.safeParse({ uploadId });
  if (!parsed.success || !z.string().uuid().safeParse(employeeId).success) {
    return { ok: false, error: 'Data tidak valid' };
  }
  const result = await apiFetch<EmployeeDocument>(
    `/employees/${employeeId}/documents`,
    { method: 'POST', body: parsed.data },
    session,
  );
  if (!result.ok) return { ok: false, error: result.error.message };
  refresh();
  return { ok: true, document: result.data };
}

export async function deleteDocumentAction(
  employeeId: string,
  documentId: string,
): Promise<ActionState> {
  const session = await sessionOrError();
  if (
    !z.string().uuid().safeParse(employeeId).success ||
    !z.string().uuid().safeParse(documentId).success
  ) {
    return { error: 'Data tidak valid' };
  }
  const result = await apiFetch(
    `/employees/${employeeId}/documents/${documentId}`,
    { method: 'DELETE' },
    session,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { success: 'Dokumen dihapus.' };
}

// --------------------------------------------------------------------- impor

export async function startImportAction(
  _prev: (ActionState & { jobId?: string }) | null,
  formData: FormData,
): Promise<ActionState & { jobId?: string }> {
  const session = await sessionOrError();
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0)
    return { error: 'Pilih file Excel (.xlsx) terlebih dahulu.' };
  if (file.size > 2 * 1024 * 1024) return { error: 'Ukuran file maksimal 2 MB.' };

  const body = new FormData();
  body.set('file', file, file.name);
  const query = new URLSearchParams({
    dryRun: formData.get('dryRun') === 'on' ? 'true' : 'false',
    createAccounts: formData.get('createAccounts') === 'on' ? 'true' : 'false',
  });
  const companyId = formData.get('companyId');
  if (typeof companyId === 'string' && companyId) query.set('companyId', companyId);

  let response: Response;
  try {
    response = await apiFetchRaw(`/employees/import?${query}`, { method: 'POST', body }, session);
  } catch {
    return { error: 'Server tidak dapat dihubungi. Coba lagi beberapa saat.' };
  }
  const json = (await response.json().catch(() => null)) as
    | { success: true; data: { jobId: string } }
    | { success: false; error: { message: string } }
    | null;
  if (!json) return { error: 'Respons server tidak valid' };
  if (!json.success) return { error: json.error.message };
  return { jobId: json.data.jobId };
}

export async function importStatusAction(
  jobId: string,
): Promise<ImportJobStatus | { error: string }> {
  const session = await sessionOrError();
  if (!/^\d{1,12}$/.test(jobId)) return { error: 'ID impor tidak valid' };
  const result = await apiFetch<ImportJobStatus>(`/employees/import/${jobId}`, {}, session);
  return result.ok ? result.data : { error: result.error.message };
}
