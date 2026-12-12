'use client';

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@hris/ui';
import { useState, useTransition } from 'react';
import { Textarea } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import {
  approveAttendanceLogAction,
  type AttendanceActionState,
  rejectAttendanceLogAction,
} from '../../absensi/actions';

/** Setujui / tolak absen cadangan (T-06.10). */
export function ReviewButtons({ id, employeeName }: { id: string; employeeName: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<AttendanceActionState | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  return (
    <div className="flex shrink-0 flex-col gap-2 sm:w-36">
      <Button
        size="sm"
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await approveAttendanceLogAction(id)))}
      >
        Setujui
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setResult(null);
        }}
      >
        <DialogTrigger asChild>
          <Button size="sm" variant="outline" disabled={pending}>
            Tolak
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tolak absen {employeeName}?</DialogTitle>
            <DialogDescription>
              Absen tidak dicatat. Alasan ditampilkan ke karyawan.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Alasan penolakan"
            placeholder="Mis. lokasi pada foto bukan di kantor"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Batal</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const response = await rejectAttendanceLogAction(id, note);
                  setResult(response);
                  if (response.ok) setOpen(false);
                })
              }
            >
              Tolak absen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {result?.error && !open ? <p className="text-destructive text-xs">{result.error}</p> : null}
    </div>
  );
}
