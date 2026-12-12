'use client';

import { Button } from '@hris/ui';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { type EraseState, eraseBiometricsAction } from './actions';

export function EraseBiometricsForm() {
  const [state, action, pending] = useActionState<EraseState, FormData>(eraseBiometricsAction, {});
  if (state.ok && state.result) {
    const r = state.result;
    return (
      <FormMessage type="success">
        Data biometrik Anda telah dihapus: {r.templatesDeleted} template wajah,{' '}
        {r.enrollmentsDeleted} pendaftaran, {r.photosDeleted} foto absen; {r.consentsRevoked}{' '}
        persetujuan dicabut.
      </FormMessage>
    );
  }
  return (
    <form
      action={action}
      className="space-y-4"
      onSubmit={(event) => {
        if (
          !window.confirm('Hapus seluruh data biometrik Anda? Tindakan ini tidak dapat dibatalkan.')
        ) {
          event.preventDefault();
        }
      }}
    >
      <FormField
        name="currentPassword"
        label="Password akun"
        type="password"
        autoComplete="current-password"
        required
      />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" required className="mt-1" />
        <span>
          Saya memahami bahwa template wajah dan foto absen saya akan dihapus permanen, persetujuan
          biometrik dicabut, dan absen dengan wajah tidak dapat dipakai sampai saya mendaftar ulang.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? 'Menghapus…' : 'Hapus data biometrik saya'}
        </Button>
        {state.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      </div>
    </form>
  );
}
