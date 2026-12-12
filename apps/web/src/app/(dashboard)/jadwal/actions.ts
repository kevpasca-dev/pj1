'use server';

import {
  createRemoteWorkDaysSchema,
  createScheduleAssignmentSchema,
  createShiftSchema,
  createWorkScheduleSchema,
  updateScheduleAssignmentSchema,
  updateShiftSchema,
  updateWorkScheduleSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';

export interface ScheduleActionState {
  ok?: boolean;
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

const invalid = (error: z.ZodError): ScheduleActionState => ({
  error: 'Periksa kembali isian Anda.',
  fieldErrors: z.flattenError(error).fieldErrors,
});

/** Kode error API → nama field form, agar pesan tampil di bawah input yang tepat. */
const FIELD_BY_CODE: Record<string, string> = {
  SHIFT_CODE_TAKEN: 'code',
  ANCHOR_NOT_MONDAY: 'cycleAnchorDate',
  ASSIGNMENT_OVERLAP: 'endDate',
  NO_EMPLOYEES: 'departmentId',
  EMPLOYEE_NOT_FOUND: 'employeeIds',
  SHIFT_NOT_FOUND: 'days',
};

function apiError(error: { code: string; message: string }): ScheduleActionState {
  const field = FIELD_BY_CODE[error.code];
  return { error: error.message, fieldErrors: field ? { [field]: [error.message] } : undefined };
}

// ----------------------------------------------------------------- Shift

export async function saveShiftAction(
  _prev: ScheduleActionState | null,
  formData: FormData,
): Promise<ScheduleActionState> {
  const current = await session();
  const id = text(formData, 'id');
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const input = {
    name: text(formData, 'name'),
    code: text(formData, 'code'),
    startTime: text(formData, 'startTime'),
    endTime: text(formData, 'endTime'),
    lateToleranceMin: text(formData, 'lateToleranceMin') || 0,
    earlyCheckinMin: text(formData, 'earlyCheckinMin') || 0,
    breakMinutes: text(formData, 'breakMinutes') || 0,
    color: text(formData, 'color') || null,
    companyId: text(formData, 'companyId') || undefined,
  };
  const parsed = id
    ? updateShiftSchema.safeParse({ ...input, companyId: undefined })
    : createShiftSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    id ? `/shifts/${id}` : '/shifts',
    // Kirim jam dalam format HH:MM (skema API mengubahnya sendiri menjadi menit).
    {
      method: id ? 'PATCH' : 'POST',
      body: { ...input, companyId: id ? undefined : input.companyId },
    },
    current,
  );
  if (!result.ok) return apiError(result.error);
  refresh();
  return { ok: true, message: id ? 'Shift diperbarui.' : 'Shift ditambahkan.' };
}

// ----------------------------------------------------------------- Pola jadwal

export async function saveScheduleAction(input: {
  id?: string;
  companyId?: string;
  name: string;
  cycleDays: number;
  days: (string | null)[];
}): Promise<ScheduleActionState> {
  const current = await session();
  if (input.id && !uuid.safeParse(input.id).success) return { error: 'ID tidak valid' };
  const body = { name: input.name, cycleDays: input.cycleDays, days: input.days };
  const parsed = input.id
    ? updateWorkScheduleSchema.safeParse(body)
    : createWorkScheduleSchema.safeParse({ ...body, companyId: input.companyId || undefined });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    input.id ? `/schedules/${input.id}` : '/schedules',
    { method: input.id ? 'PATCH' : 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return apiError(result.error);
  refresh();
  return { ok: true, message: input.id ? 'Pola jadwal diperbarui.' : 'Pola jadwal ditambahkan.' };
}

// ----------------------------------------------------------------- Penugasan

export async function createAssignmentAction(input: {
  scheduleId: string;
  target: 'employees' | 'department';
  employeeIds: string[];
  departmentId: string;
  includeSubDepartments: boolean;
  startDate: string;
  endDate: string;
  cycleAnchorDate: string;
}): Promise<ScheduleActionState> {
  const current = await session();
  const parsed = createScheduleAssignmentSchema.safeParse({
    scheduleId: input.scheduleId,
    startDate: input.startDate,
    endDate: input.endDate,
    cycleAnchorDate: input.cycleAnchorDate,
    ...(input.target === 'employees'
      ? { employeeIds: input.employeeIds.length ? input.employeeIds : undefined }
      : {
          departmentId: input.departmentId || undefined,
          includeSubDepartments: input.includeSubDepartments,
        }),
  });
  if (!parsed.success) {
    const state = invalid(parsed.error);
    // Target kosong: tampilkan pesan pada pemilih yang sedang aktif.
    if (state.fieldErrors?.employeeIds && input.target === 'department') {
      state.fieldErrors.departmentId = ['Pilih departemen'];
      delete state.fieldErrors.employeeIds;
    } else if (state.fieldErrors?.employeeIds) {
      state.fieldErrors.employeeIds = ['Pilih minimal satu karyawan'];
    }
    return state;
  }
  const result = await apiFetch<{ created: number; adjusted: number }>(
    '/schedule-assignments',
    { method: 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return apiError(result.error);
  refresh();
  const { created, adjusted } = result.data;
  return {
    ok: true,
    message: `Jadwal ditugaskan ke ${created} karyawan${adjusted ? `; ${adjusted} penugasan lama disesuaikan` : ''}.`,
  };
}

export async function endAssignmentAction(
  id: string,
  endDate: string,
): Promise<ScheduleActionState> {
  const current = await session();
  const parsed = updateScheduleAssignmentSchema.safeParse({ endDate });
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    `/schedule-assignments/${id}`,
    { method: 'PATCH', body: parsed.data },
    current,
  );
  if (!result.ok) return apiError(result.error);
  refresh();
  return { ok: true, message: 'Tanggal selesai penugasan diperbarui.' };
}

// ----------------------------------------------------------------- WFH per tanggal

export async function createRemoteDaysAction(input: {
  employeeIds: string[];
  startDate: string;
  endDate: string;
  reason: string;
}): Promise<ScheduleActionState> {
  const current = await session();
  const parsed = createRemoteWorkDaysSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch<{ created: number; skipped: number }>(
    '/remote-days',
    { method: 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return apiError(result.error);
  refresh();
  const { created, skipped } = result.data;
  return {
    ok: true,
    message: `${created} hari WFH ditambahkan${skipped ? ` (${skipped} sudah ada, dilewati)` : ''}.`,
  };
}

// ----------------------------------------------------------------- Hapus

const DELETABLE = ['shifts', 'schedules', 'schedule-assignments', 'remote-days'] as const;

export async function deleteScheduleItemAction(
  kind: (typeof DELETABLE)[number],
  id: string,
): Promise<ScheduleActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success || !DELETABLE.includes(kind))
    return { error: 'Data tidak valid' };
  const result = await apiFetch(`/${kind}/${id}`, { method: 'DELETE' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Data dihapus.' };
}
