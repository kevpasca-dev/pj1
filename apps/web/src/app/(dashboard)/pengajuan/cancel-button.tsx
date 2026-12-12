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
import type { RequestKind } from '@/lib/hris/types';
import { cancelRequestAction, type RequestActionState } from './actions';

/** Batalkan pengajuan (T-07.04). Koreksi tidak butuh alasan. */
export function CancelRequestButton({
  kind,
  id,
  label,
  approved,
}: {
  kind: RequestKind;
  id: string;
  label: string;
  approved: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<RequestActionState | null>(null);
  const [pending, startTransition] = useTransition();
  const needsReason = kind !== 'ATTENDANCE_CORRECTION';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setResult(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Batalkan
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Batalkan {label}?</DialogTitle>
          <DialogDescription>
            {approved
              ? 'Pengajuan ini sudah disetujui. Saldo cuti dikembalikan dan status absensi pada tanggal tersebut dilepas.'
              : 'Pengajuan ditarik dan tidak lagi muncul di daftar penyetuju.'}
          </DialogDescription>
        </DialogHeader>
        {needsReason ? (
          <Textarea
            aria-label="Alasan pembatalan"
            placeholder="Mis. rencana berubah"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}
        {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Tutup</Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={pending || (needsReason && reason.trim().length < 3)}
            onClick={() =>
              startTransition(async () => {
                const response = await cancelRequestAction(kind, id, reason);
                setResult(response);
                if (response.ok) setOpen(false);
              })
            }
          >
            {pending ? 'Membatalkan…' : 'Ya, batalkan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
