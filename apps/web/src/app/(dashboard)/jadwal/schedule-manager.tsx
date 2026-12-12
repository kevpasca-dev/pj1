'use client';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@hris/ui';
import { useState, useTransition } from 'react';
import { Badge, NativeSelect } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { Shift, WorkSchedule } from '@/lib/hris/types';
import { deleteScheduleItemAction, type ScheduleActionState, saveScheduleAction } from './actions';
import { WEEKDAY_SHORT } from './calendar-view';

const WEEKDAY_LONG = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

/** Label hari dalam siklus: mingguan → nama hari, rotasi → "Hari n". */
export const cycleDayLabel = (cycleDays: number, index: number, short = false) =>
  cycleDays === 7 ? (short ? WEEKDAY_SHORT : WEEKDAY_LONG)[index]! : `Hari ${index + 1}`;

export function ScheduleManager({
  schedules,
  shifts,
  canManage,
  companyId,
}: {
  schedules: WorkSchedule[];
  shifts: Shift[];
  canManage: boolean;
  companyId?: string;
}) {
  const [editing, setEditing] = useState<WorkSchedule | 'new' | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function remove(schedule: WorkSchedule) {
    if (!window.confirm(`Hapus pola "${schedule.name}"?`)) return;
    startTransition(async () => {
      const result = await deleteScheduleItemAction('schedules', schedule.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: `Pola "${schedule.name}" dihapus.` },
      );
    });
  }

  return (
    <div className="space-y-4">
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Pola mingguan (7 hari, mulai Senin) atau rotasi (mis. 4 hari: malam, malam, libur, libur).
        </p>
        {canManage ? (
          <Button size="sm" onClick={() => setEditing('new')} disabled={shifts.length === 0}>
            Tambah pola
          </Button>
        ) : null}
      </div>
      {schedules.length === 0 ? (
        <p className="text-muted-foreground text-sm">Belum ada pola jadwal.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {schedules.map((s) => (
            <Card key={s.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
                <div>
                  <CardTitle className="text-base">{s.name}</CardTitle>
                  <CardDescription>
                    {s.cycleDays === 7 ? 'Mingguan' : `Rotasi ${s.cycleDays} hari`} ·{' '}
                    {s.activeAssignments} penugasan aktif
                  </CardDescription>
                </div>
                {canManage ? (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                      onClick={() => setEditing(s)}
                    >
                      Ubah
                    </button>
                    <button
                      type="button"
                      className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                      disabled={pending}
                      onClick={() => remove(s)}
                    >
                      Hapus
                    </button>
                  </div>
                ) : null}
              </CardHeader>
              <CardContent>
                <ol className="flex flex-wrap gap-1.5">
                  {s.days.map((d) => (
                    <li
                      key={d.dayIndex}
                      className="min-w-14 rounded-md border px-2 py-1 text-center text-xs"
                      style={
                        d.shift
                          ? { boxShadow: `inset 0 3px 0 ${d.shift.color ?? '#64748b'}` }
                          : undefined
                      }
                    >
                      <span className="text-muted-foreground block">
                        {cycleDayLabel(s.cycleDays, d.dayIndex, true)}
                      </span>
                      <strong>{d.shift?.code ?? 'Libur'}</strong>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {editing ? (
            <ScheduleForm
              key={editing === 'new' ? 'new' : editing.id}
              schedule={editing === 'new' ? null : editing}
              shifts={shifts}
              companyId={companyId}
              onDone={(text) => {
                setEditing(null);
                setMessage({ type: 'success', text });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ScheduleForm({
  schedule,
  shifts,
  companyId,
  onDone,
}: {
  schedule: WorkSchedule | null;
  shifts: Shift[];
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const defaultShift = shifts[0]?.id ?? null;
  const [name, setName] = useState(schedule?.name ?? '');
  const [days, setDays] = useState<(string | null)[]>(
    schedule?.days.map((d) => d.shiftId) ??
      [0, 1, 2, 3, 4, 5, 6].map((i) => (i < 5 ? defaultShift : null)),
  );
  const [state, setState] = useState<ScheduleActionState | null>(null);
  const [pending, startTransition] = useTransition();

  function resize(length: number) {
    const n = Math.min(31, Math.max(1, Math.round(length) || 1));
    setDays((current) => Array.from({ length: n }, (_, i) => current[i] ?? null));
  }

  function submit() {
    startTransition(async () => {
      const result = await saveScheduleAction({
        id: schedule?.id,
        companyId,
        name,
        cycleDays: days.length,
        days,
      });
      setState(result);
      if (result.ok) onDone(result.message ?? 'Tersimpan.');
    });
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{schedule ? 'Ubah pola jadwal' : 'Tambah pola jadwal'}</DialogTitle>
        <DialogDescription>
          Panjang siklus 7 = mingguan (hari pertama Senin). Selain 7 = pola rotasi yang berulang
          sejak tanggal acuan penugasan.
        </DialogDescription>
      </DialogHeader>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      <FormField
        name="name"
        label="Nama pola"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        errors={state?.fieldErrors?.name}
      />
      <FormField
        name="cycleDays"
        type="number"
        min={1}
        max={31}
        label="Panjang siklus (hari)"
        value={days.length}
        onChange={(e) => resize(Number(e.target.value))}
        errors={state?.fieldErrors?.cycleDays}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">
          Shift per hari <Badge>{days.filter(Boolean).length} hari kerja</Badge>
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {days.map((shiftId, index) => (
            <label key={index} className="flex items-center gap-2 text-sm">
              <span className="w-16 shrink-0">{cycleDayLabel(days.length, index)}</span>
              <NativeSelect
                value={shiftId ?? ''}
                onChange={(e) =>
                  setDays((current) =>
                    current.map((v, i) => (i === index ? e.target.value || null : v)),
                  )
                }
              >
                <option value="">— Libur —</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.startTime}–{s.endTime}
                  </option>
                ))}
              </NativeSelect>
            </label>
          ))}
        </div>
        {state?.fieldErrors?.days ? (
          <p className="text-destructive text-xs">{state.fieldErrors.days[0]}</p>
        ) : null}
      </fieldset>
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  );
}
