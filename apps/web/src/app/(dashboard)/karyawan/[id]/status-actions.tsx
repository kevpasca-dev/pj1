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
import { FormMessage } from '@/components/form-field';
import { setEmployeeActiveAction } from '../actions';

/** Tombol nonaktifkan / aktifkan kembali dengan dialog konfirmasi (T-03.07). */
export function StatusActions({
  employeeId,
  employeeName,
  isActive,
}: {
  employeeId: string;
  employeeName: string;
  isActive: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error?: string; success?: string } | null>(null);

  function submit() {
    startTransition(async () => {
      const response = await setEmployeeActiveAction(employeeId, !isActive);
      setResult(response);
      if (!response.error) setOpen(false);
    });
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setResult(null);
        }}
      >
        <DialogTrigger asChild>
          <Button variant={isActive ? 'destructive' : 'default'}>
            {isActive ? 'Nonaktifkan' : 'Aktifkan kembali'}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isActive ? `Nonaktifkan ${employeeName}?` : `Aktifkan kembali ${employeeName}?`}
            </DialogTitle>
            <DialogDescription asChild>
              {isActive ? (
                <div className="space-y-2">
                  <p>Tindakan ini akan:</p>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>mencabut akses login dan semua sesi aktif,</li>
                    <li>menghapus permanen data wajah (template) karyawan,</li>
                    <li>melepas perangkat terdaftar,</li>
                    <li>memindahkan bawahan langsung ke atasan berikutnya.</li>
                  </ul>
                  <p>Riwayat absensi & dokumen tetap tersimpan.</p>
                </div>
              ) : (
                <p>
                  Data karyawan aktif kembali. Akun login tetap nonaktif sampai diaktifkan di menu
                  Pengguna, dan wajah perlu didaftarkan ulang.
                </p>
              )}
            </DialogDescription>
          </DialogHeader>
          {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Batal</Button>
            </DialogClose>
            <Button
              variant={isActive ? 'destructive' : 'default'}
              onClick={submit}
              disabled={pending}
            >
              {pending ? 'Memproses…' : isActive ? 'Ya, nonaktifkan' : 'Ya, aktifkan'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {result?.success ? (
        <div className="w-full basis-full">
          <FormMessage type="success">{result.success}</FormMessage>
        </div>
      ) : null}
    </>
  );
}
