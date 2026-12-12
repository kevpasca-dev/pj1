'use client';

import { REQUEST_ATTACHMENT_MAX_BYTES } from '@hris/shared';
import { Button, Input, Label } from '@hris/ui';
import { useActionState } from 'react';
import { TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { createCorrectionAction, type RequestActionState } from '../actions';

/** Form koreksi absensi (T-07.10). Kosongkan jam yang sudah benar. */
export function CorrectionForm({
  workDate,
  currentCheckIn,
  currentCheckOut,
  hasCheckIn,
}: {
  workDate: string;
  currentCheckIn: string;
  currentCheckOut: string;
  hasCheckIn: boolean;
}) {
  const [state, formAction, submitting] = useActionState<RequestActionState | null, FormData>(
    createCorrectionAction,
    null,
  );
  const errors = state?.fieldErrors;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      <input type="hidden" name="workDate" value={workDate} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          name="checkIn"
          label={hasCheckIn ? 'Jam masuk yang benar' : 'Jam masuk (wajib)'}
          type="time"
          required={!hasCheckIn}
          placeholder={currentCheckIn}
          hint={hasCheckIn ? `Tercatat ${currentCheckIn}; kosongkan bila sudah benar` : undefined}
          errors={errors?.checkIn}
        />
        <FormField
          name="checkOut"
          label="Jam pulang yang benar"
          type="time"
          hint={
            currentCheckOut
              ? `Tercatat ${currentCheckOut}; kosongkan bila sudah benar`
              : 'Kosongkan bila belum pulang'
          }
          errors={errors?.checkOut}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="checkOutNextDay" className="size-4" />
        Jam pulang jatuh keesokan harinya (shift malam)
      </label>
      <TextareaField
        name="reason"
        label="Alasan"
        required
        maxLength={1000}
        placeholder="Mis. ponsel mati sehingga tidak bisa absen pulang"
        errors={errors?.reason}
      />
      <div className="space-y-1.5">
        <Label htmlFor="attachment">Bukti pendukung (opsional)</Label>
        <Input
          id="attachment"
          name="attachment"
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          aria-describedby="attachment-hint"
        />
        <p id="attachment-hint" className="text-muted-foreground text-xs">
          PDF, JPG, atau PNG maks. {REQUEST_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.
        </p>
        {errors?.attachment ? (
          <p className="text-destructive text-xs">{errors.attachment[0]}</p>
        ) : null}
      </div>
      <Button type="submit" disabled={submitting}>
        {submitting ? 'Mengirim…' : 'Kirim koreksi'}
      </Button>
    </form>
  );
}
