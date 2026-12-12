'use client';

import { Button } from '@hris/ui';
import { useActionState, useTransition, useState } from 'react';
import { SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { DelegateCandidate } from '@/lib/hris/types';
import {
  type ActionState,
  createDelegationAction,
  revokeDelegationAction,
} from '../../notifikasi/actions';

const option = (c: DelegateCandidate) => ({
  value: c.id,
  label: `${c.name}${c.employeeNo ? ` (${c.employeeNo})` : ''} · ${c.roleName}`,
});

export function DelegationForm({
  candidates,
  delegators,
}: {
  candidates: DelegateCandidate[];
  /** Diisi untuk HR: boleh membuat delegasi atas nama penyetuju lain. */
  delegators: DelegateCandidate[] | null;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(
    createDelegationAction,
    {},
  );
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      {delegators ? (
        <SelectField
          name="delegatorId"
          label="Pemberi delegasi"
          placeholder="Saya sendiri"
          options={delegators.map(option)}
          errors={errors.delegatorId}
        />
      ) : null}
      <SelectField
        name="delegateId"
        label="Penerima delegasi"
        placeholder="Pilih rekan…"
        required
        options={candidates.map(option)}
        errors={errors.delegateId}
      />
      <FormField name="startDate" label="Mulai" type="date" required errors={errors.startDate} />
      <FormField name="endDate" label="Selesai" type="date" required errors={errors.endDate} />
      <div className="sm:col-span-2">
        <TextareaField
          name="reason"
          label="Alasan (opsional)"
          maxLength={500}
          errors={errors.reason}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Buat delegasi'}
        </Button>
        {state.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
        {state.ok ? <FormMessage type="success">{state.message}</FormMessage> : null}
      </div>
    </form>
  );
}

export function RevokeDelegationButton({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          if (!window.confirm('Cabut delegasi ini?')) return;
          startTransition(async () => {
            const result = await revokeDelegationAction(id);
            setError(result.ok ? null : (result.error ?? 'Gagal'));
          });
        }}
      >
        {pending ? 'Mencabut…' : 'Cabut'}
      </Button>
      {error ? <span className="text-destructive text-xs">{error}</span> : null}
    </div>
  );
}
