'use client';

import { Button } from '@hris/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { resetPasswordAction } from '../actions';

export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const isInvite = searchParams.get('invite') === '1';
  const [state, formAction, pending] = useActionState(resetPasswordAction, null);

  if (!token) {
    return (
      <div className="space-y-4">
        <FormMessage type="error">
          Tautan tidak lengkap. Buka kembali tautan dari email Anda.
        </FormMessage>
        <Link href="/forgot-password" className="text-primary text-sm hover:underline">
          Minta tautan baru
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">
          {isInvite ? 'Buat password' : 'Atur ulang password'}
        </h2>
        <p className="text-muted-foreground text-sm">
          {isInvite
            ? 'Selamat datang! Buat password untuk akun HRIS Anda.'
            : 'Masukkan password baru. Semua sesi login Anda yang lain akan diakhiri.'}
        </p>
      </div>
      {state?.error ? (
        <FormMessage type="error">
          {state.error}{' '}
          {state.fieldErrors ? null : (
            <Link href="/forgot-password" className="underline">
              Minta tautan baru
            </Link>
          )}
        </FormMessage>
      ) : null}
      <input type="hidden" name="token" value={token} />
      <FormField
        name="password"
        label="Password baru"
        type="password"
        autoComplete="new-password"
        required
        autoFocus
        hint="Minimal 8 karakter, berisi huruf besar, huruf kecil, dan angka."
        errors={state?.fieldErrors?.password}
      />
      <FormField
        name="confirmPassword"
        label="Ulangi password baru"
        type="password"
        autoComplete="new-password"
        required
        errors={state?.fieldErrors?.confirmPassword}
      />
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Menyimpan…' : 'Simpan password'}
      </Button>
    </form>
  );
}
