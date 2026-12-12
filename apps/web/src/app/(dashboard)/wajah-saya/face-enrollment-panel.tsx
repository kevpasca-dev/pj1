'use client';

import { FACE_CONSENT_TEXT, FACE_STATUS_LABEL } from '@hris/shared';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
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
import { Badge } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import type { FaceStatusInfo } from '@/lib/hris/types';
import {
  type FaceActionState,
  giveFaceConsentAction,
  revokeFaceConsentAction,
} from '../wajah/actions';
import { EnrollmentWizard } from './enrollment-wizard';

const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(iso));

/**
 * Consent + wizard pendaftaran wajah (T-05.10). `assisted` = HR mendaftarkan karyawan lain
 * (consent dicatat atas nama karyawan, mis. setelah karyawan menandatangani formulir).
 */
export function FaceEnrollmentPanel({
  info,
  assisted = false,
}: {
  info: FaceStatusInfo;
  assisted?: boolean;
}) {
  const [agreed, setAgreed] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [result, setResult] = useState<FaceActionState | null>(null);
  const [pending, startTransition] = useTransition();
  const employeeId = assisted ? info.employeeId : undefined;
  const consentCurrent = info.consent?.current === true;
  const latest = info.latestEnrollment;
  const engineReady = info.engine.status === 'ready';

  function consent() {
    startTransition(async () => setResult(await giveFaceConsentAction(employeeId)));
  }

  function revoke() {
    startTransition(async () => {
      const response = await revokeFaceConsentAction(employeeId);
      setResult(response);
      setWizardOpen(false);
    });
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Status wajah{assisted ? ` — ${info.fullName}` : ''}
            <Badge
              tone={
                info.faceStatus === 'ACTIVE'
                  ? 'success'
                  : info.faceStatus === 'PENDING'
                    ? 'warning'
                    : info.faceStatus === 'REJECTED'
                      ? 'danger'
                      : 'neutral'
              }
            >
              {FACE_STATUS_LABEL[info.faceStatus]}
            </Badge>
          </CardTitle>
          <CardDescription>
            {info.faceStatus === 'ACTIVE'
              ? 'Wajah terdaftar dan dapat dipakai untuk absen. Daftar ulang bila penampilan berubah banyak.'
              : info.faceStatus === 'PENDING'
                ? 'Pendaftaran menunggu persetujuan HR. Sementara itu gunakan absen cadangan (PIN/GPS).'
                : info.faceStatus === 'REJECTED'
                  ? `Pendaftaran ditolak${latest?.rejectReason ? `: ${latest.rejectReason}` : ''}. Silakan daftar ulang.`
                  : 'Wajah belum terdaftar. Absen dengan wajah bersifat opsional.'}
          </CardDescription>
        </CardHeader>
        {latest ? (
          <CardContent className="text-muted-foreground text-sm">
            Pendaftaran terakhir: {dateTime(latest.createdAt)} ({latest.photoCount} foto)
          </CardContent>
        ) : null}
      </Card>

      {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
      {result?.ok ? <FormMessage type="success">{result.message}</FormMessage> : null}

      {!consentCurrent ? (
        <Card>
          <CardHeader>
            <CardTitle>Persetujuan pemrosesan data biometrik</CardTitle>
            <CardDescription>
              {info.consent
                ? 'Teks persetujuan telah diperbarui. Baca dan setujui kembali untuk melanjutkan.'
                : 'Wajib disetujui sebelum wajah didaftarkan (UU No. 27/2022 tentang Pelindungan Data Pribadi).'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              className="bg-muted/40 max-h-72 overflow-y-auto rounded-md border p-4 text-sm whitespace-pre-line"
              tabIndex={0}
              aria-label="Teks persetujuan"
            >
              {FACE_CONSENT_TEXT}
            </div>
            <p className="text-muted-foreground text-xs">
              Penjelasan lengkap pemrosesan data:{' '}
              <a
                href="/kebijakan-privasi"
                target="_blank"
                rel="noopener"
                className="underline underline-offset-4"
              >
                Kebijakan Privasi
              </a>
              . Anda dapat menarik persetujuan atau menghapus data biometrik kapan saja di menu
              Privasi &amp; Data Saya.
            </p>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
              />
              {assisted
                ? `${info.fullName} telah membaca dan menyetujui pernyataan di atas (persetujuan tertulis disimpan HR).`
                : 'Saya telah membaca, memahami, dan menyetujui pernyataan di atas.'}
            </label>
            <Button onClick={consent} disabled={!agreed || pending}>
              {pending ? 'Menyimpan…' : 'Setujui'}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {info.faceStatus === 'NOT_ENROLLED' ? 'Daftarkan wajah' : 'Daftar ulang wajah'}
            </CardTitle>
            <CardDescription>
              Ambil {info.rules.photosMin} foto: menghadap depan, menoleh ke kiri, dan menoleh ke
              kanan. Foto diambil otomatis saat posisi wajah sudah tepat.
              {info.rules.requireHrApproval && !assisted
                ? ' Pendaftaran akan ditinjau HR sebelum aktif.'
                : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!engineReady ? (
              <FormMessage type="error">
                Pengenalan wajah belum tersedia di server. Hubungi administrator.
              </FormMessage>
            ) : wizardOpen ? (
              <EnrollmentWizard
                employeeId={employeeId}
                onDone={(state) => {
                  setResult(state);
                  setWizardOpen(false);
                }}
              />
            ) : (
              <Button
                onClick={() => {
                  setResult(null);
                  setWizardOpen(true);
                }}
              >
                Mulai pengambilan foto
              </Button>
            )}
            <div className="text-muted-foreground flex flex-wrap items-center gap-2 border-t pt-4 text-xs">
              <span>
                Disetujui {info.consent ? dateTime(info.consent.agreedAt) : ''} (versi{' '}
                {info.consent?.version}).
              </span>
              <Dialog>
                <DialogTrigger asChild>
                  <button type="button" className="text-destructive underline">
                    Tarik persetujuan
                  </button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Tarik persetujuan biometrik?</DialogTitle>
                    <DialogDescription>
                      Seluruh data wajah{assisted ? ` ${info.fullName}` : ' Anda'} akan dihapus
                      permanen dan absen beralih ke metode cadangan. Tindakan ini tidak dapat
                      dibatalkan.
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Batal</Button>
                    </DialogClose>
                    <DialogClose asChild>
                      <Button variant="destructive" onClick={revoke} disabled={pending}>
                        Ya, tarik & hapus
                      </Button>
                    </DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
