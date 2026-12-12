'use server';

import {
  type LoginResponse,
  forgotPasswordSchema,
  loginSchema,
  passwordSchema,
} from '@hris/shared';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiRequest, clientIpFrom } from '@/lib/auth/api-client';
import { REFRESH_COOKIE, clearSessionCookies, writeSessionCookies } from '@/lib/auth/cookies';
import { homePathFor, safeNextPath } from '@/lib/auth/routes';
import { getSession } from '@/lib/auth/session';

export interface FormState {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Nilai yang dikembalikan agar input tidak kosong setelah gagal. */
  values?: Record<string, string>;
}

const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
};

async function clientIp() {
  return clientIpFrom(await headers());
}

export async function loginAction(_prev: FormState | null, formData: FormData): Promise<FormState> {
  const identifier = text(formData, 'identifier');
  const fingerprint = text(formData, 'deviceFingerprint');
  const parsed = loginSchema.safeParse({
    identifier,
    password: text(formData, 'password'),
    device: fingerprint
      ? { fingerprint, name: text(formData, 'deviceName') || 'Browser' }
      : undefined,
  });
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
      values: { identifier },
    };
  }

  const result = await apiRequest<LoginResponse>('/auth/login', {
    method: 'POST',
    body: parsed.data,
    clientIp: await clientIp(),
  });
  if (!result.ok) {
    const message =
      result.status === 429
        ? 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'
        : result.error.message;
    return { error: message, values: { identifier } };
  }

  writeSessionCookies(await cookies(), result.data);
  redirect(safeNextPath(text(formData, 'next')) ?? homePathFor(result.data.user.role));
}

export async function forgotPasswordAction(
  _prev: FormState | null,
  formData: FormData,
): Promise<FormState> {
  const email = text(formData, 'email');
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values: { email } };
  }
  const result = await apiRequest('/auth/forgot-password', {
    method: 'POST',
    body: parsed.data,
    clientIp: await clientIp(),
  });
  if (!result.ok) {
    return {
      error:
        result.status === 429
          ? 'Terlalu banyak permintaan. Coba lagi dalam 15 menit.'
          : result.error.message,
      values: { email },
    };
  }
  return {
    success:
      'Jika email tersebut terdaftar, tautan untuk mengatur ulang password telah dikirim. Periksa kotak masuk Anda.',
  };
}

const resetFormSchema = z
  .object({
    token: z.string().min(20, 'Tautan tidak valid'),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Konfirmasi password tidak sama',
    path: ['confirmPassword'],
  });

export async function resetPasswordAction(
  _prev: FormState | null,
  formData: FormData,
): Promise<FormState> {
  const parsed = resetFormSchema.safeParse({
    token: text(formData, 'token'),
    password: text(formData, 'password'),
    confirmPassword: text(formData, 'confirmPassword'),
  });
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const result = await apiRequest('/auth/reset-password', {
    method: 'POST',
    body: { token: parsed.data.token, password: parsed.data.password },
    clientIp: await clientIp(),
  });
  if (!result.ok) return { error: result.error.message };

  // Semua sesi lama sudah dicabut API; bersihkan juga cookie di browser ini.
  clearSessionCookies(await cookies());
  redirect('/login?reset=1');
}

export async function logoutAction(): Promise<void> {
  const store = await cookies();
  const refreshToken = store.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    await apiRequest('/auth/logout', {
      method: 'POST',
      body: { refreshToken },
      clientIp: await clientIp(),
    });
  }
  clearSessionCookies(store);
  redirect('/login');
}

export async function logoutAllAction(): Promise<void> {
  const session = await getSession();
  if (session) {
    await apiRequest('/auth/logout-all', {
      method: 'POST',
      accessToken: session.accessToken,
      clientIp: await clientIp(),
    });
  }
  clearSessionCookies(await cookies());
  redirect('/login');
}
