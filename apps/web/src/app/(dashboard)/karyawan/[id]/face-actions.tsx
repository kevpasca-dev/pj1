'use client';

import {
  Button,
  buttonVariants,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@hris/ui';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { FormMessage } from '@/components/form-field';
import { type FaceActionState, resetEmployeeFaceAction } from '../../wajah/actions';

/** Daftarkan (didampingi HR) / reset wajah karyawan (FR-FACE-07, T-05.11). */
export function FaceActions({
  employeeId,
  employeeName,
  canEnroll,
  canReset,
  enrolled,
}: {
  employeeId: string;
  employeeName: string;
  canEnroll: boolean;
  canReset: boolean;
  enrolled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<FaceActionState | null>(null);

  function reset() {
    startTransition(async () => setResult(await resetEmployeeFaceAction(employeeId)));
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canEnroll ? (
          <Link
            href={`/wajah/daftar/${employeeId}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {enrolled ? 'Daftar ulang wajah' : 'Daftarkan wajah'}
          </Link>
        ) : null}
        {canReset && enrolled ? (
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={pending}>
                Reset wajah
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Reset wajah {employeeName}?</DialogTitle>
                <DialogDescription>
                  Semua template wajah dihapus permanen. Karyawan harus mendaftar ulang sebelum bisa
                  absen dengan wajah. Persetujuan biometrik tetap tersimpan.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Batal</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button variant="destructive" onClick={reset}>
                    Ya, reset
                  </Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
      {result?.ok ? <FormMessage type="success">{result.message}</FormMessage> : null}
    </div>
  );
}
