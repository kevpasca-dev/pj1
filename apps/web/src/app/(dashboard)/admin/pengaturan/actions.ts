'use server';

import { companySettingsPatchSchema } from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, can, getSession } from '@/lib/auth/session';

export interface SettingsState {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

const num = (form: FormData, key: string) => {
  const raw = form.get(key);
  return typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : undefined;
};

/** Simpan pengaturan privasi & retensi (T-10.05). */
export async function savePrivacySettingsAction(
  _prev: SettingsState,
  form: FormData,
): Promise<SettingsState> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (!can(session.claims, 'settings:manage')) return { error: 'Anda tidak berwenang' };
  const companyId = z.string().uuid().safeParse(form.get('companyId'));
  if (!companyId.success) return { error: 'Perusahaan tidak valid' };
  const parsed = companySettingsPatchSchema.safeParse({
    attendance: { photoRetentionDays: num(form, 'photoRetentionDays') },
    privacy: {
      inactiveBiometricDays: num(form, 'inactiveBiometricDays'),
      auditLogRetentionDays: num(form, 'auditLogRetentionDays'),
    },
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path.at(-1));
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return { error: 'Periksa kembali isian Anda.', fieldErrors };
  }
  const result = await apiFetch(
    `/companies/${companyId.data}/settings`,
    { method: 'PATCH', body: parsed.data },
    session,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, message: 'Pengaturan disimpan.' };
}
