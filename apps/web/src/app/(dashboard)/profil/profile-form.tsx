'use client';

import { GENDER_LABEL, Gender } from '@hris/shared';
import { Button } from '@hris/ui';
import { useActionState } from 'react';
import { SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { type ProfileState, updateMyProfileAction } from './actions';

export function ProfileForm({
  initial,
}: {
  initial: {
    phone: string | null;
    address: string | null;
    birthDate: string | null;
    gender: string | null;
  };
}) {
  const [state, action, pending] = useActionState<ProfileState | null, FormData>(
    updateMyProfileAction,
    null,
  );
  const err = (key: string) => state?.fieldErrors?.[key];
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2" noValidate>
      {state?.error ? (
        <div className="sm:col-span-2">
          <FormMessage type="error">{state.error}</FormMessage>
        </div>
      ) : null}
      {state?.success ? (
        <div className="sm:col-span-2">
          <FormMessage type="success">{state.success}</FormMessage>
        </div>
      ) : null}
      <FormField
        name="phone"
        type="tel"
        label="Telepon"
        defaultValue={initial.phone ?? ''}
        errors={err('phone')}
      />
      <FormField
        name="birthDate"
        type="date"
        label="Tanggal lahir"
        defaultValue={initial.birthDate ?? ''}
        errors={err('birthDate')}
      />
      <SelectField
        name="gender"
        label="Jenis kelamin"
        placeholder="— Pilih —"
        defaultValue={initial.gender ?? ''}
        options={Object.values(Gender).map((g) => ({ value: g, label: GENDER_LABEL[g] }))}
        errors={err('gender')}
      />
      <div className="sm:col-span-2">
        <TextareaField
          name="address"
          label="Alamat"
          rows={3}
          defaultValue={initial.address ?? ''}
          errors={err('address')}
        />
      </div>
      <div className="flex justify-end sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </div>
    </form>
  );
}
