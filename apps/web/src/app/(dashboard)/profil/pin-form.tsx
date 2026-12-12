'use client';

import { Button } from '@hris/ui';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { type AttendanceActionState, setAttendancePinAction } from '../absensi/actions';

/** Buat/ganti PIN absen cadangan (T-06.10). */
export function PinForm({ pinSet }: { pinSet: boolean }) {
  const [state, action, pending] = useActionState<AttendanceActionState, FormData>(
    setAttendancePinAction,
    {},
  );
  return (
    <form action={action} className="grid max-w-xl gap-4 sm:grid-cols-3" noValidate>
      <p className="text-muted-foreground text-sm sm:col-span-3">
        {pinSet || state.ok
          ? 'PIN absen sudah dibuat. Isi formulir ini untuk menggantinya.'
          : 'Belum ada PIN. PIN 6 angka dipakai untuk absen cadangan bila absen wajah tidak memungkinkan.'}
      </p>
      <FormField
        name="password"
        type="password"
        label="Password akun"
        autoComplete="current-password"
        required
      />
      <FormField
        name="pin"
        type="password"
        label="PIN baru (6 angka)"
        inputMode="numeric"
        maxLength={6}
        autoComplete="off"
        required
      />
      <FormField
        name="confirmPin"
        type="password"
        label="Ulangi PIN"
        inputMode="numeric"
        maxLength={6}
        autoComplete="off"
        required
      />
      {state.error ? (
        <div className="sm:col-span-3">
          <FormMessage type="error">
            <p>{state.error}</p>
            {state.details?.length ? (
              <ul className="list-disc pl-5">
                {state.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            ) : null}
          </FormMessage>
        </div>
      ) : null}
      {state.ok ? (
        <div className="sm:col-span-3">
          <FormMessage type="success">{state.message}</FormMessage>
        </div>
      ) : null}
      <div className="sm:col-span-3">
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan PIN'}
        </Button>
      </div>
    </form>
  );
}
