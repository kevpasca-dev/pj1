'use client';

import {
  ATTENDANCE_LOG_RESULT_LABEL,
  ATTENDANCE_METHOD_LABEL,
  ATTENDANCE_REJECT_MESSAGE,
  type AttendanceLogResult,
  type AttendanceMethod,
  type AttendanceRejectReason,
} from '@hris/shared';
import { Button, Card } from '@hris/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/fields';
import { formatTime, RESULT_TONE } from '@/lib/hris/attendance-ui';

interface LiveEvent {
  employeeId: string | null;
  employeeName: string | null;
  logId: string;
  type: 'IN' | 'OUT';
  method: AttendanceMethod;
  result: AttendanceLogResult;
  rejectReason: string | null;
  occurredAt: string;
}

const MAX_EVENTS = 30;

/** Aliran absen real-time lewat SSE (BFF). Tabel di halaman disegarkan berkala saat ada absen. */
export function LiveFeed() {
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const router = useRouter();
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRefreshRef = useRef(autoRefresh);

  useEffect(() => {
    autoRefreshRef.current = autoRefresh;
  }, [autoRefresh]);

  useEffect(() => {
    const source = new EventSource('/bff/attendance/stream');
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false); // EventSource menyambung ulang otomatis.
    source.addEventListener('attendance', (message) => {
      const event = JSON.parse((message as MessageEvent<string>).data) as LiveEvent;
      setEvents((prev) => [event, ...prev].slice(0, MAX_EVENTS));
      if (autoRefreshRef.current && !refreshTimer.current) {
        // Kumpulkan beberapa absen beruntun menjadi satu penyegaran.
        refreshTimer.current = setTimeout(() => {
          refreshTimer.current = null;
          router.refresh();
        }, 3000);
      }
    });
    return () => {
      source.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [router]);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <span
            className={`size-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-muted-foreground'}`}
            aria-hidden="true"
          />
          Absen terbaru {connected ? '(langsung)' : '(menyambungkan…)'}
        </h2>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
          />
          Segarkan tabel otomatis
        </label>
      </div>
      {events.length === 0 ? (
        <p className="text-muted-foreground text-sm">Menunggu absen masuk…</p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto text-sm" aria-live="polite">
          {events.map((e) => (
            <li key={e.logId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <span className="font-medium">{e.employeeName ?? 'Wajah tidak dikenal'}</span>{' '}
                <span className="text-muted-foreground">
                  {e.type === 'IN' ? 'masuk' : 'pulang'} {formatTime(e.occurredAt)} ·{' '}
                  {ATTENDANCE_METHOD_LABEL[e.method]}
                </span>
                {e.rejectReason ? (
                  <p className="text-destructive text-xs">
                    {ATTENDANCE_REJECT_MESSAGE[e.rejectReason as AttendanceRejectReason] ??
                      e.rejectReason}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={RESULT_TONE[e.result]}>{ATTENDANCE_LOG_RESULT_LABEL[e.result]}</Badge>
                <Link href={`/absensi/log/${e.logId}`} className="text-primary text-xs underline">
                  Bukti
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {events.length ? (
        <Button size="sm" variant="outline" onClick={() => setEvents([])}>
          Bersihkan
        </Button>
      ) : null}
    </Card>
  );
}
