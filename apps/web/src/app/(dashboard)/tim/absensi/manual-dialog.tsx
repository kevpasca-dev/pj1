'use client';

import { ATTENDANCE_STATUS_LABEL, AttendanceStatus } from '@hris/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from '@hris/ui';
import { useActionState, useState } from 'react';
import { NativeSelect, Textarea } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { type AttendanceActionState, manualAttendanceAction } from '../../absensi/actions';

/** Input/koreksi absensi manual oleh HR (T-06.15). Jam dalam WIB. */
export function ManualDialog({
  employeeId,
  employeeName,
  workDate,
  checkIn,
  checkOut,
}: {
  employeeId: string;
  employeeName: string;
  workDate: string;
  checkIn?: string;
  checkOut?: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<AttendanceActionState, FormData>(
    manualAttendanceAction,
    {},
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Koreksi
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Koreksi absensi {employeeName}</DialogTitle>
          <DialogDescription>
            Jam dalam WIB. Kosongkan jam dan pilih status untuk Tidak Hadir/Cuti/Sakit. Status
            dihitung otomatis dari jadwal bila tidak dipilih.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="employeeId" value={employeeId} />
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label htmlFor="m-date">Tanggal</Label>
              <Input id="m-date" name="workDate" type="date" defaultValue={workDate} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="m-in">Masuk</Label>
              <Input id="m-in" name="checkIn" type="time" defaultValue={checkIn} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="m-out">Pulang</Label>
              <Input id="m-out" name="checkOut" type="time" defaultValue={checkOut} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="m-status">Status</Label>
            <NativeSelect id="m-status" name="status" defaultValue="">
              <option value="">Otomatis dari jadwal</option>
              {Object.values(AttendanceStatus).map((s) => (
                <option key={s} value={s}>
                  {ATTENDANCE_STATUS_LABEL[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="m-note">Alasan koreksi</Label>
            <Textarea id="m-note" name="note" required minLength={3} maxLength={500} />
          </div>
          {state.error ? (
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
          ) : null}
          {state.ok ? <FormMessage type="success">{state.message}</FormMessage> : null}
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending ? 'Menyimpan…' : 'Simpan'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
