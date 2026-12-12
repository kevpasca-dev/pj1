'use client';

import { Button } from '@hris/ui';
import { useActionState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { type SettingsState, savePrivacySettingsAction } from './actions';

export function PrivacySettingsForm({
  companyId,
  values,
}: {
  companyId: string;
  values: {
    photoRetentionDays: number;
    inactiveBiometricDays: number;
    auditLogRetentionDays: number;
  };
}) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(
    savePrivacySettingsAction,
    {},
  );
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-3">
      <input type="hidden" name="companyId" value={companyId} />
      <FormField
        name="photoRetentionDays"
        label="Retensi foto absen (hari)"
        type="number"
        min={1}
        max={3650}
        required
        defaultValue={values.photoRetentionDays}
        hint="Foto bukti absen dihapus otomatis setelah masa ini."
        errors={errors.photoRetentionDays}
      />
      <FormField
        name="inactiveBiometricDays"
        label="Hapus biometrik karyawan nonaktif (hari)"
        type="number"
        min={0}
        max={365}
        required
        defaultValue={values.inactiveBiometricDays}
        hint="Sejak akun dinonaktifkan. 0 = pada job malam berikutnya."
        errors={errors.inactiveBiometricDays}
      />
      <FormField
        name="auditLogRetentionDays"
        label="Retensi audit log (hari)"
        type="number"
        min={365}
        max={3650}
        required
        defaultValue={values.auditLogRetentionDays}
        hint="Minimal 365 hari."
        errors={errors.auditLogRetentionDays}
      />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
        {state.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
        {state.ok ? <FormMessage type="success">{state.message}</FormMessage> : null}
      </div>
    </form>
  );
}
