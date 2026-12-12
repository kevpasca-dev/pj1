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
  approveFaceEnrollmentAction,
  type FaceActionState,
  rejectFaceEnrollmentAction,
} from './actions';

/** Setujui / tolak satu pendaftaran wajah (T-05.11). */
export function ReviewActions({ id, employeeName }: { id: string; employeeName: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<FaceActionState | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');

  function approve() {
    startTransition(async () => setResult(await approveFaceEnrollmentAction(id)));
  }

  function reject() {
    startTransition(async () => {
      const response = await rejectFaceEnrollmentAction(id, reason);
      setResult(response);
      if (response.ok) setRejectOpen(false);
    });
  }

  return (
    <div className="flex shrink-0 flex-col gap-2 sm:w-40">
      <Button onClick={approve} disabled={pending}>
        Setujui
      </Button>
      <Dialog
        open={rejectOpen}
        onOpenChange={(next) => {
          setRejectOpen(next);
          if (next) setResult(null);
        }}
      >
        <DialogTrigger asChild>
          <Button variant="outline" disabled={pending}>
            Tolak
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tolak pendaftaran wajah {employeeName}?</DialogTitle>
            <DialogDescription>
              Embedding wajah dihapus dan karyawan diminta mendaftar ulang. Alasan ditampilkan ke
              karyawan.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Alasan penolakan"
            placeholder="Mis. foto bukan wajah karyawan yang bersangkutan"
            value={reason}
            maxLength={255}
            onChange={(e) => setReason(e.target.value)}
          />
          {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Batal</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={reject}
              disabled={pending || reason.trim().length < 3}
            >
              {pending ? 'Memproses…' : 'Tolak'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {result?.error && !rejectOpen ? <FormMessage type="error">{result.error}</FormMessage> : null}
    </div>
  );
}
