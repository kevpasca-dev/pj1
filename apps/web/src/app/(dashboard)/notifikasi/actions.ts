'use server';

import {
  bulkApprovalSchema,
  configurableRequestTypeSchema,
  createDelegationSchema,
  notificationPreferencesSchema,
  saveApprovalFlowSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';
import type { BulkDecisionResult } from '@/lib/hris/types';

export interface ActionState<T = undefined> {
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

function invalid(error: z.ZodError): ActionState<never> {
  return {
    error: error.issues[0]?.message ?? 'Periksa kembali isian Anda.',
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[] | undefined>,
  };
}

// ----------------------------------------------------------------- notifikasi (T-08.07)

export async function markAllReadAction(): Promise<ActionState> {
  const result = await apiFetch(
    '/notifications/read-all',
    { method: 'POST', body: {} },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Semua notifikasi ditandai sudah dibaca.' };
}

export async function markReadAction(id: string): Promise<ActionState> {
  if (!uuid.safeParse(id).success) return { error: 'Data tidak valid' };
  const result = await apiFetch(
    `/notifications/${id}/read`,
    { method: 'POST', body: {} },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true };
}

export async function setEmailNotificationsAction(enabled: boolean): Promise<ActionState> {
  const parsed = notificationPreferencesSchema.safeParse({ emailNotifications: enabled });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    '/notifications/preferences',
    { method: 'PUT', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  return {
    ok: true,
    message: enabled ? 'Salinan notifikasi akan dikirim ke email.' : 'Email notifikasi dimatikan.',
  };
}

// ----------------------------------------------------------------- persetujuan massal (T-08.06)

export async function bulkDecideAction(
  ids: string[],
  decision: 'APPROVED' | 'REJECTED',
  note: string,
): Promise<ActionState<BulkDecisionResult>> {
  const parsed = bulkApprovalSchema.safeParse({ ids, decision, note });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch<BulkDecisionResult>(
    '/approvals/bulk',
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  const { succeeded, failed } = result.data;
  return {
    ok: failed === 0,
    data: result.data,
    message: `${succeeded} pengajuan ${decision === 'APPROVED' ? 'disetujui' : 'ditolak'}${failed ? `, ${failed} gagal` : ''}.`,
    error: failed ? `${failed} pengajuan gagal diproses` : undefined,
  };
}

// ----------------------------------------------------------------- delegasi (T-08.02)

export async function createDelegationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const value = (key: string) => {
    const v = formData.get(key);
    return typeof v === 'string' ? v.trim() : '';
  };
  const parsed = createDelegationSchema.safeParse({
    delegatorId: value('delegatorId'),
    delegateId: value('delegateId'),
    startDate: value('startDate'),
    endDate: value('endDate'),
    reason: value('reason'),
  });
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    '/approvals/delegations',
    { method: 'POST', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Delegasi dibuat; penerima sudah diberi tahu.' };
}

export async function revokeDelegationAction(id: string): Promise<ActionState> {
  if (!uuid.safeParse(id).success) return { error: 'Data tidak valid' };
  const result = await apiFetch(
    `/approvals/delegations/${id}`,
    { method: 'DELETE' },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Delegasi dicabut.' };
}

// ----------------------------------------------------------------- alur persetujuan (T-08.01)

export async function saveFlowAction(
  requestType: string,
  input: {
    name: string;
    isActive: boolean;
    steps: { approverType: string; roleId?: string | null }[];
  },
): Promise<ActionState> {
  const type = configurableRequestTypeSchema.safeParse(requestType);
  const parsed = saveApprovalFlowSchema.safeParse(input);
  if (!type.success) return { error: 'Jenis pengajuan tidak valid' };
  if (!parsed.success) return invalid(parsed.error);
  const result = await apiFetch(
    `/approval-flows/${type.data}`,
    { method: 'PUT', body: parsed.data },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Alur disimpan. Berlaku untuk pengajuan baru.' };
}

export async function resetFlowAction(requestType: string): Promise<ActionState> {
  const type = configurableRequestTypeSchema.safeParse(requestType);
  if (!type.success) return { error: 'Jenis pengajuan tidak valid' };
  const result = await apiFetch(
    `/approval-flows/${type.data}`,
    { method: 'DELETE' },
    await session(),
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Alur dikembalikan ke bawaan (atasan langsung).' };
}
