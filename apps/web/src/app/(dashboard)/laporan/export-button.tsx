'use client';

import { Button } from '@hris/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReportExportStatus } from '@/lib/hris/types';

type Format = 'XLSX' | 'PDF';

interface Props {
  type: 'DAILY' | 'MONTHLY' | 'DISCIPLINE' | 'FACE_REJECTIONS';
  filters: Record<string, string>;
}

type ApiBody<T> = { success: true; data: T } | { success: false; error: { message: string } };

/** Mulai ekspor (job background), pantau statusnya, lalu tampilkan tautan unduh. */
export function ExportButtons({ type, filters }: Props) {
  const [busy, setBusy] = useState<Format | null>(null);
  const [status, setStatus] = useState<ReportExportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function poll(jobId: string, attempt = 0) {
    const res = await fetch(`/bff/reports/export/${jobId}`, { cache: 'no-store' });
    const body = (await res.json()) as ApiBody<ReportExportStatus>;
    if (!body.success) {
      setError(body.error.message);
      setBusy(null);
      return;
    }
    setStatus(body.data);
    if (body.data.state === 'completed' || body.data.state === 'failed') {
      setBusy(null);
      if (body.data.state === 'failed') setError(body.data.error ?? 'Ekspor gagal');
      return;
    }
    if (attempt > 180) {
      setError('Ekspor terlalu lama. Coba lagi nanti.');
      setBusy(null);
      return;
    }
    timer.current = setTimeout(() => void poll(jobId, attempt + 1), attempt < 10 ? 700 : 2000);
  }

  async function start(format: Format) {
    setBusy(format);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch('/bff/reports/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, format, filters }),
      });
      const body = (await res.json()) as ApiBody<{ jobId: string }>;
      if (!body.success) {
        setError(body.error.message);
        setBusy(null);
        return;
      }
      await poll(body.data.jobId);
    } catch {
      setError('Tidak dapat menghubungi server');
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={busy !== null}
        onClick={() => void start('XLSX')}
      >
        {busy === 'XLSX' ? 'Menyiapkan…' : 'Ekspor Excel'}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy !== null}
        onClick={() => void start('PDF')}
      >
        {busy === 'PDF' ? 'Menyiapkan…' : 'Ekspor PDF'}
      </Button>
      <span aria-live="polite" className="text-sm">
        {busy && status ? (
          <span className="text-muted-foreground">Diproses… {status.progress}%</span>
        ) : null}
        {!busy && status?.downloadUrl ? (
          <a href={status.downloadUrl} className="text-primary font-medium hover:underline">
            Unduh {status.fileName}
            <span className="text-muted-foreground font-normal">
              {' '}
              ({status.rows} baris · tautan berlaku {Math.round((status.expiresInSec ?? 0) / 60)}{' '}
              menit)
            </span>
          </a>
        ) : null}
        {error ? (
          <span role="alert" className="text-destructive">
            {error}
          </span>
        ) : null}
      </span>
    </div>
  );
}
