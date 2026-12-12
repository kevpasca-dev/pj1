'use client';

import { REQUEST_ATTACHMENT_MAX_BYTES } from '@hris/shared';
import { Button, Card, Input, Label } from '@hris/ui';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { formatDays, SKIP_REASON_LABEL } from '@/lib/hris/requests-ui';
import type { LeaveBalanceItem, LeavePreview } from '@/lib/hris/types';
import { createLeaveAction, previewLeaveAction, type RequestActionState } from '../actions';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

/** Semua tanggal pada bulan "YYYY-MM". */
function monthDays(month: string): string[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** Form pengajuan cuti (T-07.08): saldo, pratinjau hari efektif, kalender, lampiran. */
export function LeaveForm({ balances, year }: { balances: LeaveBalanceItem[]; year: number }) {
  const [state, formAction, submitting] = useActionState<RequestActionState | null, FormData>(
    createLeaveAction,
    null,
  );
  const [typeId, setTypeId] = useState(balances[0]!.leaveType.id);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [halfDay, setHalfDay] = useState(false);
  const [preview, setPreview] = useState<RequestActionState<LeavePreview> | null>(null);
  const [loading, startPreview] = useTransition();

  const selected = balances.find((b) => b.leaveType.id === typeId) ?? balances[0]!;
  const effectiveEnd = halfDay ? startDate : endDate || startDate;
  const errors = state?.fieldErrors;

  useEffect(() => {
    if (!startDate || !effectiveEnd || effectiveEnd < startDate) return;
    const timer = setTimeout(() => {
      startPreview(async () => {
        setPreview(
          await previewLeaveAction({
            leaveTypeId: typeId,
            startDate,
            endDate: effectiveEnd,
            halfDay,
          }),
        );
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [typeId, startDate, effectiveEnd, halfDay]);

  const data = startDate && preview?.data ? preview.data : null;
  const counted = new Set(data?.dates ?? []);
  const skipped = new Map((data?.skipped ?? []).map((s) => [s.date, s.reason]));
  const months = startDate
    ? [...new Set([startDate.slice(0, 7), (effectiveEnd || startDate).slice(0, 7)])]
    : [];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <form action={formAction} className="space-y-4" noValidate>
        {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
        <SelectField
          name="leaveTypeId"
          label="Jenis"
          value={typeId}
          onChange={(e) => setTypeId(e.target.value)}
          errors={errors?.leaveTypeId}
          options={balances.map((b) => ({
            value: b.leaveType.id,
            label: b.limited
              ? `${b.leaveType.name} (sisa ${formatDays(b.available)})`
              : b.leaveType.name,
          }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            name="startDate"
            label="Tanggal mulai"
            type="date"
            required
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (!endDate || endDate < e.target.value) setEndDate(e.target.value);
            }}
            errors={errors?.startDate}
          />
          <FormField
            name="endDate"
            label="Tanggal selesai"
            type="date"
            min={startDate || undefined}
            disabled={halfDay}
            value={halfDay ? startDate : endDate}
            onChange={(e) => setEndDate(e.target.value)}
            errors={errors?.endDate}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="halfDay"
            checked={halfDay}
            onChange={(e) => setHalfDay(e.target.checked)}
            className="size-4"
          />
          Setengah hari (0,5 hari, satu tanggal)
        </label>
        {errors?.halfDay ? <p className="text-destructive text-xs">{errors.halfDay[0]}</p> : null}
        <TextareaField
          name="reason"
          label="Alasan"
          required
          maxLength={1000}
          placeholder="Mis. acara keluarga di luar kota"
          errors={errors?.reason}
        />
        <div className="space-y-1.5">
          <Label htmlFor="attachment">
            Lampiran {selected.leaveType.requiresAttachment ? '(wajib)' : '(opsional)'}
          </Label>
          <Input
            id="attachment"
            name="attachment"
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            required={selected.leaveType.requiresAttachment}
            aria-describedby="attachment-hint"
            aria-invalid={errors?.attachment ? true : undefined}
          />
          <p id="attachment-hint" className="text-muted-foreground text-xs">
            PDF, JPG, atau PNG maks. {REQUEST_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB
            {selected.leaveType.requiresAttachment ? ' — mis. surat keterangan dokter.' : '.'}
          </p>
          {errors?.attachment ? (
            <p className="text-destructive text-xs">{errors.attachment[0]}</p>
          ) : null}
        </div>
        <Button type="submit" disabled={submitting || (data !== null && !data.sufficient)}>
          {submitting ? 'Mengirim…' : 'Kirim pengajuan'}
        </Button>
      </form>

      <aside className="space-y-4" aria-live="polite">
        <Card className="space-y-1 p-4">
          <p className="text-muted-foreground text-sm">{selected.leaveType.name}</p>
          {selected.limited ? (
            <>
              <p className="text-2xl font-semibold tabular-nums">
                {formatDays(data?.available ?? selected.available)}
              </p>
              <p className="text-muted-foreground text-xs">
                Sisa saldo {year} (sudah dikurangi pengajuan yang menunggu)
              </p>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">Tanpa kuota tahunan.</p>
          )}
        </Card>
        {startDate ? (
          <Card className="space-y-3 p-4">
            {preview?.error ? (
              <p className="text-destructive text-sm" role="alert">
                {preview.error}
              </p>
            ) : data ? (
              <>
                <p className="text-sm">
                  Dihitung <strong>{formatDays(data.totalDays)}</strong>
                  {loading ? ' …' : ''}
                </p>
                {!data.sufficient ? (
                  <p className="text-destructive text-sm" role="alert">
                    Saldo tidak cukup untuk pengajuan ini.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">Menghitung…</p>
            )}
            {months.map((month) => {
              const days = monthDays(month);
              const offset = (new Date(`${days[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
              return (
                <div key={month}>
                  <p className="mb-1 text-sm font-medium">{monthLabel(month)}</p>
                  <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
                    {WEEKDAYS.map((d) => (
                      <div key={d} className="text-muted-foreground py-0.5">
                        {d}
                      </div>
                    ))}
                    {Array.from({ length: offset }, (_, i) => (
                      <div key={`k-${i}`} />
                    ))}
                    {days.map((day) => {
                      const inRange = day >= startDate && day <= (effectiveEnd || startDate);
                      const reason = skipped.get(day);
                      return (
                        <div
                          key={day}
                          title={
                            reason
                              ? SKIP_REASON_LABEL[reason]
                              : counted.has(day)
                                ? 'Dihitung cuti'
                                : undefined
                          }
                          className={`rounded py-1 tabular-nums ${
                            counted.has(day)
                              ? 'bg-primary text-primary-foreground font-semibold'
                              : inRange && reason
                                ? 'bg-muted text-muted-foreground line-through'
                                : ''
                          }`}
                        >
                          {Number(day.slice(8))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {data?.skipped.length ? (
              <ul className="text-muted-foreground space-y-0.5 text-xs">
                {data.skipped.map((s) => (
                  <li key={s.date}>
                    {s.date}: {SKIP_REASON_LABEL[s.reason]} — tidak dihitung
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        ) : null}
      </aside>
    </div>
  );
}
