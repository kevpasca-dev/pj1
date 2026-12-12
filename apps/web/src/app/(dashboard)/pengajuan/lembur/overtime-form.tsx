'use client';

import { OVERTIME_MAX_MINUTES } from '@hris/shared';
import { Button } from '@hris/ui';
import { useActionState, useState } from 'react';
import { TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { formatMinutes } from '@/lib/hris/requests-ui';
import { createOvertimeAction, type RequestActionState } from '../actions';

const toMinutes = (value: string) =>
  /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;

/** Form pengajuan lembur (T-07.09). Jam selesai ≤ jam mulai = melewati tengah malam. */
export function OvertimeForm() {
  const [state, formAction, submitting] = useActionState<RequestActionState | null, FormData>(
    createOvertimeAction,
    null,
  );
  const [start, setStart] = useState('17:00');
  const [end, setEnd] = useState('19:00');
  const errors = state?.fieldErrors;
  const startMin = toMinutes(start);
  const endMin = toMinutes(end);
  const duration =
    startMin !== null && endMin !== null && startMin !== endMin
      ? (endMin - startMin + 24 * 60) % (24 * 60)
      : null;
  const crossesMidnight = startMin !== null && endMin !== null && endMin < startMin;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      <FormField
        name="workDate"
        label="Tanggal kerja"
        type="date"
        required
        errors={errors?.workDate}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          name="startTime"
          label="Jam mulai"
          type="time"
          required
          value={start}
          onChange={(e) => setStart(e.target.value)}
          errors={errors?.startTime}
        />
        <FormField
          name="endTime"
          label="Jam selesai"
          type="time"
          required
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          errors={errors?.endTime}
          hint={crossesMidnight ? 'Selesai keesokan harinya' : undefined}
        />
      </div>
      <p className="text-sm" aria-live="polite">
        Durasi: <strong>{formatMinutes(duration)}</strong>
        {duration !== null && duration > OVERTIME_MAX_MINUTES ? (
          <span className="text-destructive"> — maksimal {OVERTIME_MAX_MINUTES / 60} jam</span>
        ) : null}
      </p>
      <TextareaField
        name="reason"
        label="Pekerjaan / alasan"
        required
        maxLength={1000}
        placeholder="Mis. menyelesaikan laporan tutup buku"
        errors={errors?.reason}
      />
      <Button type="submit" disabled={submitting}>
        {submitting ? 'Mengirim…' : 'Kirim pengajuan'}
      </Button>
    </form>
  );
}
