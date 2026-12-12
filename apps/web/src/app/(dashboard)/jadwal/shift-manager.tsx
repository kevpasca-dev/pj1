'use client';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hris/ui';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { Badge } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { Shift } from '@/lib/hris/types';
import { deleteScheduleItemAction, type ScheduleActionState, saveShiftAction } from './actions';

const hours = (minutes: number) =>
  `${Math.floor(minutes / 60)} j${minutes % 60 ? ` ${minutes % 60} m` : ''}`;

export function ShiftManager({
  shifts,
  canManage,
  companyId,
}: {
  shifts: Shift[];
  canManage: boolean;
  companyId?: string;
}) {
  const [editing, setEditing] = useState<Partial<Shift> | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function remove(shift: Shift) {
    if (!window.confirm(`Hapus shift "${shift.name}"?`)) return;
    startTransition(async () => {
      const result = await deleteScheduleItemAction('shifts', shift.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: `Shift "${shift.name}" dihapus.` },
      );
    });
  }

  return (
    <div className="space-y-4">
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-sm">
          Jam pulang lebih awal dari jam masuk berarti shift malam (pulang keesokan harinya).
        </p>
        {canManage ? (
          <Button size="sm" onClick={() => setEditing({})}>
            Tambah shift
          </Button>
        ) : null}
      </div>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Shift</TableHead>
              <TableHead>Jam kerja</TableHead>
              <TableHead>Toleransi terlambat</TableHead>
              <TableHead>Check-in paling awal</TableHead>
              <TableHead>Istirahat</TableHead>
              <TableHead>Dipakai</TableHead>
              {canManage ? <TableHead className="text-right">Aksi</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shifts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground text-center">
                  Belum ada shift.
                </TableCell>
              </TableRow>
            ) : (
              shifts.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <span
                        className="size-3 rounded-sm"
                        style={{ background: s.color ?? '#64748b' }}
                        aria-hidden="true"
                      />
                      <span className="font-medium">{s.name}</span>
                      <Badge>{s.code}</Badge>
                    </span>
                  </TableCell>
                  <TableCell>
                    {s.startTime}–{s.endTime}{' '}
                    {s.crossesMidnight ? <Badge tone="info">+1 hari</Badge> : null}
                    <span className="text-muted-foreground block text-xs">
                      {hours(s.durationMinutes)} · kerja efektif {hours(s.workMinutes)}
                    </span>
                  </TableCell>
                  <TableCell>{s.lateToleranceMin} menit</TableCell>
                  <TableCell>{s.earlyCheckinMin} menit sebelum masuk</TableCell>
                  <TableCell>{s.breakMinutes} menit</TableCell>
                  <TableCell>{s.scheduleDayCount ?? 0} hari pola</TableCell>
                  {canManage ? (
                    <TableCell className="text-right">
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
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          {editing ? (
            <ShiftForm
              key={editing.id ?? 'new'}
              shift={editing}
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

function ShiftForm({
  shift,
  companyId,
  onDone,
}: {
  shift: Partial<Shift>;
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState<ScheduleActionState | null, FormData>(
    saveShiftAction,
    null,
  );
  useEffect(() => {
    if (state?.ok) onDone(state.message ?? 'Tersimpan.');
  }, [state, onDone]);
  const errors = state?.fieldErrors;

  return (
    <form action={action} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{shift.id ? 'Ubah shift' : 'Tambah shift'}</DialogTitle>
        <DialogDescription>Kode unik per perusahaan, mis. REG, PAGI, MALAM.</DialogDescription>
      </DialogHeader>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      {shift.id ? <input type="hidden" name="id" value={shift.id} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <FormField
            name="name"
            label="Nama"
            required
            defaultValue={shift.name}
            errors={errors?.name}
          />
        </div>
        <FormField
          name="code"
          label="Kode"
          required
          defaultValue={shift.code}
          errors={errors?.code}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          name="startTime"
          type="time"
          label="Jam masuk"
          required
          defaultValue={shift.startTime ?? '08:00'}
          errors={errors?.startTime}
        />
        <FormField
          name="endTime"
          type="time"
          label="Jam pulang"
          required
          defaultValue={shift.endTime ?? '17:00'}
          errors={errors?.endTime}
          hint="Lebih awal dari jam masuk = shift malam."
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField
          name="lateToleranceMin"
          type="number"
          min={0}
          max={240}
          label="Toleransi terlambat (menit)"
          defaultValue={shift.lateToleranceMin ?? 0}
          errors={errors?.lateToleranceMin}
        />
        <FormField
          name="earlyCheckinMin"
          type="number"
          min={0}
          max={720}
          label="Check-in awal (menit)"
          defaultValue={shift.earlyCheckinMin ?? 60}
          errors={errors?.earlyCheckinMin}
        />
        <FormField
          name="breakMinutes"
          type="number"
          min={0}
          max={480}
          label="Istirahat (menit)"
          defaultValue={shift.breakMinutes ?? 60}
          errors={errors?.breakMinutes}
        />
      </div>
      <FormField
        name="color"
        type="color"
        label="Warna di kalender"
        className="h-10 w-20 p-1"
        defaultValue={shift.color ?? '#2563eb'}
        errors={errors?.color}
      />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  );
}
