'use client';

import { Button } from '@hris/ui';
import Link from 'next/link';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { forgotPasswordAction } from '../actions';

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, null);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      {state?.success ? (
        <FormMessage type="success">{state.success}</FormMessage>
      ) : (
        <>
          <FormField
            name="email"
            label="Email"
            type="email"
            autoComplete="email"
            required
            autoFocus
            key={`email-${state?.values?.email ?? ''}`}
            defaultValue={state?.values?.email}
            errors={state?.fieldErrors?.email}
          />
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? 'Mengirim…' : 'Kirim tautan'}
          </Button>
        </>
      )}
      <p className="text-center text-sm">
        <Link href="/login" className="text-primary hover:underline">
          Kembali ke halaman masuk
        </Link>
      </p>
    </form>
  );
}
