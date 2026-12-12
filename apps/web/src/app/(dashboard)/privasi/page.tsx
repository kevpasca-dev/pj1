import { FACE_STATUS_LABEL } from '@hris/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  buttonVariants,
} from '@hris/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { PageHeader, PageSkeleton } from '@/components/fields';
import { apiFetch, requireSession } from '@/lib/auth/session';
import { formatDateTime } from '@/lib/hris/format';
import type { FaceStatusInfo } from '@/lib/hris/types';
import { EraseBiometricsForm } from './erase-form';

export const metadata: Metadata = { title: 'Privasi & data saya' };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Privasi & data saya"
        description="Hak Anda sebagai subjek data pribadi menurut UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi."
      />
      <Suspense fallback={<PageSkeleton />}>
        <PrivacyContent />
      </Suspense>
    </div>
  );
}

async function PrivacyContent() {
  const session = await requireSession();
  const isEmployee = !!session.claims.emp;
  const face = isEmployee ? await apiFetch<FaceStatusInfo>('/face/status', {}, session) : null;
  const status = face?.ok ? face.data : null;
  const hasBiometrics = !!status && (status.faceStatus !== 'NOT_ENROLLED' || !!status.consent);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Unduh salinan data saya</CardTitle>
          <CardDescription>
            Berisi data akun, profil kepegawaian, riwayat absensi & log (termasuk lokasi), pengajuan
            cuti/lembur/koreksi, persetujuan biometrik, perangkat, dan notifikasi dalam format JSON.
            Template wajah tidak disertakan karena disimpan terenkripsi dan tidak dapat dibaca.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <a href="/unduh/data-pribadi" download className={buttonVariants({ variant: 'outline' })}>
            Unduh data pribadi (JSON)
          </a>
          <p className="text-muted-foreground mt-2 text-xs">
            Setiap unduhan dicatat di audit log. Maksimal 5 kali per jam.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Perbaikan & penghapusan data</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            Nomor HP, alamat, dan data diri lain dapat Anda perbaiki di{' '}
            <Link href="/profil" className="underline underline-offset-4">
              Profil Saya
            </Link>
            . Data kepegawaian (jabatan, departemen, tanggal masuk) diperbaiki oleh HR.
          </p>
          <p>
            Riwayat absensi dan pengajuan tetap disimpan selama masa yang diwajibkan peraturan
            ketenagakerjaan, lalu dihapus sesuai kebijakan retensi perusahaan. Untuk permintaan lain
            terkait data pribadi, hubungi HR atau petugas pelindungan data (DPO) perusahaan.
          </p>
        </CardContent>
      </Card>

      {isEmployee ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle>Hapus data biometrik saya</CardTitle>
            <CardDescription>
              Menghapus template wajah, pendaftaran wajah, dan semua foto bukti absen Anda, serta
              mencabut persetujuan biometrik. Setelah itu Anda absen dengan metode cadangan (PIN)
              atau mendaftarkan wajah kembali.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {status ? (
              <p className="text-sm">
                Status wajah saat ini: <strong>{FACE_STATUS_LABEL[status.faceStatus]}</strong>
                {status.consent
                  ? ` · persetujuan diberikan ${formatDateTime(status.consent.agreedAt)}`
                  : ' · belum ada persetujuan aktif'}
              </p>
            ) : null}
            {status && !hasBiometrics ? (
              <p className="text-muted-foreground text-sm">
                Tidak ada template wajah atau persetujuan aktif. Foto bukti absen lama tetap bisa
                dihapus dengan formulir ini.
              </p>
            ) : null}
            <EraseBiometricsForm />
          </CardContent>
        </Card>
      ) : null}

      <p className="text-muted-foreground text-sm">
        Baca{' '}
        <Link href="/kebijakan-privasi" className="underline underline-offset-4">
          Kebijakan Privasi
        </Link>{' '}
        untuk penjelasan lengkap data yang kami proses, tujuannya, dan masa penyimpanannya.
      </p>
    </>
  );
}
