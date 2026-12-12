'use client';

import { EMPLOYEE_IMPORT_COLUMNS, type ImportJobStatus, IMPORT_MAX_ROWS } from '@hris/shared';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  buttonVariants,
} from '@hris/ui';
import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import { NativeSelect } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { type ActionState, importStatusAction, startImportAction } from '../actions';

const HEADER_BY_KEY = new Map<string, string>(
  EMPLOYEE_IMPORT_COLUMNS.map((c) => [c.key, c.header]),
);

export function ImportForm({
  companies,
  defaultCompanyId,
  canCreateAccounts,
}: {
  companies: { id: string; name: string }[];
  defaultCompanyId?: string;
  canCreateAccounts: boolean;
}) {
  const [state, formAction, pending] = useActionState<
    (ActionState & { jobId?: string }) | null,
    FormData
  >(startImportAction, null);
  // Status disimpan bersama jobId-nya agar hasil impor sebelumnya tidak tampil untuk job baru.
  const [polled, setPolled] = useState<{
    jobId: string;
    status?: ImportJobStatus;
    error?: string;
  } | null>(null);
  const current = polled && polled.jobId === state?.jobId ? polled : null;
  const status = current?.status ?? null;
  const pollError = current?.error ?? null;

  // Pantau status job di background sampai selesai.
  useEffect(() => {
    const jobId = state?.jobId;
    if (!jobId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const result = await importStatusAction(jobId);
      if (cancelled) return;
      if ('error' in result) return setPolled({ jobId, error: result.error });
      setPolled({ jobId, status: result });
      if (result.state !== 'completed' && result.state !== 'failed') timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state?.jobId]);

  const result = status?.result;
  const running =
    !!state?.jobId && !!status && status.state !== 'completed' && status.state !== 'failed';

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Unduh template</CardTitle>
          <CardDescription>
            Kolom biru wajib diisi. Maksimal {IMPORT_MAX_ROWS} baris & 2 MB per file. Lembar
            &ldquo;Petunjuk&rdquo; menjelaskan format setiap kolom.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Route Handler unduhan berkas, bukan halaman: <Link> tidak cocok. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/unduh/template-impor" className={buttonVariants({ variant: 'outline' })}>
            Unduh template (.xlsx)
          </a>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Unggah file</CardTitle>
          <CardDescription>
            Jalankan uji coba dulu untuk memeriksa error tanpa menyimpan data.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={formAction} className="space-y-4">
            {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
            {companies.length ? (
              <div className="space-y-1.5">
                <label htmlFor="companyId" className="text-sm font-medium">
                  Perusahaan
                </label>
                <NativeSelect id="companyId" name="companyId" defaultValue={defaultCompanyId}>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <label htmlFor="file" className="text-sm font-medium">
                File Excel
              </label>
              <input
                id="file"
                name="file"
                type="file"
                required
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-transparent file:px-3 file:py-1.5"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="dryRun" defaultChecked className="size-4" />
              Uji coba saja (validasi tanpa menyimpan)
            </label>
            {canCreateAccounts ? (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="createAccounts" className="size-4" />
                Buat akun login & kirim undangan untuk baris yang memiliki email
              </label>
            ) : null}
            <Button type="submit" disabled={pending || running}>
              {pending ? 'Mengunggah…' : running ? 'Memproses…' : 'Mulai impor'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {pollError ? <FormMessage type="error">{pollError}</FormMessage> : null}

      {state?.jobId && status ? (
        <Card aria-live="polite">
          <CardHeader>
            <CardTitle className="text-base">3. Hasil</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {status.state === 'failed' ? (
              <FormMessage type="error">{status.failedReason}</FormMessage>
            ) : !result ? (
              <div>
                <div className="bg-muted h-2 overflow-hidden rounded-full">
                  <div
                    className="bg-primary h-full transition-all"
                    style={{ width: `${status.progress}%` }}
                  />
                </div>
                <p className="text-muted-foreground mt-2 text-sm">Memproses… {status.progress}%</p>
              </div>
            ) : (
              <>
                <FormMessage type={result.failedRows ? 'error' : 'success'}>
                  {result.dryRun
                    ? `Uji coba: ${result.created} dari ${result.totalRows} baris valid dan siap diimpor.`
                    : `${result.created} karyawan berhasil diimpor${result.accountsCreated ? `, ${result.accountsCreated} akun dibuat & diundang` : ''}.`}
                  {result.failedRows ? ` ${result.failedRows} baris bermasalah.` : ''}
                </FormMessage>
                {result.errors.length ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`/unduh/impor/${status.jobId}`}
                        className={buttonVariants({ variant: 'outline', size: 'sm' })}
                      >
                        Unduh laporan error (.xlsx)
                      </a>
                    </div>
                    <div className="max-h-96 overflow-auto rounded-lg border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-20">Baris</TableHead>
                            <TableHead>Kolom</TableHead>
                            <TableHead>Kesalahan</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {result.errors.slice(0, 200).map((error, index) => (
                            <TableRow key={`${error.row}-${error.field}-${index}`}>
                              <TableCell>{error.row}</TableCell>
                              <TableCell>{HEADER_BY_KEY.get(error.field) ?? error.field}</TableCell>
                              <TableCell>{error.message}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    {result.errors.length > 200 ? (
                      <p className="text-muted-foreground text-xs">
                        Menampilkan 200 dari {result.errors.length} error. Unduh laporan untuk
                        daftar lengkap.
                      </p>
                    ) : null}
                  </>
                ) : null}
                {!result.dryRun && result.created ? (
                  <Link href="/karyawan" className="text-primary text-sm hover:underline">
                    Lihat daftar karyawan
                  </Link>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
