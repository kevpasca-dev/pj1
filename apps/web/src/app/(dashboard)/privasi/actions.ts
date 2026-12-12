'use server';

import { eraseBiometricsSchema } from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { apiFetch, getSession } from '@/lib/auth/session';
import type { EraseBiometricsResult } from '@/lib/hris/types';

export interface EraseState {
  ok?: boolean;
  error?: string;
  result?: EraseBiometricsResult;
}

/** Hapus data biometrik milik sendiri (T-10.06); wajib konfirmasi password & centang. */
export async function eraseBiometricsAction(
  _prev: EraseState,
  form: FormData,
): Promise<EraseState> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (form.get('confirm') !== 'on') {
    return { error: 'Centang pernyataan bahwa Anda memahami akibat penghapusan.' };
  }
  const parsed = eraseBiometricsSchema.safeParse({ currentPassword: form.get('currentPassword') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Password wajib diisi' };
  const result = await apiFetch<EraseBiometricsResult>(
    '/me/privacy/erase-biometrics',
    { method: 'POST', body: parsed.data },
    session,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, result: result.data };
}
