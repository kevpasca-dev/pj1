'use server';

import { updateMyProfileSchema } from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';

export interface ProfileState {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

const FIELDS = ['phone', 'address', 'birthDate', 'gender'] as const;

export async function updateMyProfileAction(
  _prev: ProfileState | null,
  formData: FormData,
): Promise<ProfileState> {
  const session = await getSession();
  if (!session) redirect('/login');
  const input = Object.fromEntries(FIELDS.map((key) => [key, String(formData.get(key) ?? '')]));
  const parsed = updateMyProfileSchema.safeParse(input);
  // Error tanpa path = "Tidak ada perubahan" (semua kosong) → tetap kirim untuk mengosongkan.
  if (!parsed.success && parsed.error.issues.some((issue) => issue.path.length)) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  // Isian kosong berarti menghapus nilai.
  const body: Record<string, unknown> = parsed.success ? { ...parsed.data } : {};
  for (const key of FIELDS) if (body[key] === undefined) body[key] = null;

  const result = await apiFetch('/employees/me', { method: 'PATCH', body }, session);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { success: 'Profil diperbarui.' };
}
