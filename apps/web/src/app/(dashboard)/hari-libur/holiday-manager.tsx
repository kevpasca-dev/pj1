'use client';

import { HOLIDAY_TYPE_LABEL, HolidayType, parseHolidayText } from '@hris/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hris/ui';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { Badge, SelectField, Textarea } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { formatDate } from '@/lib/hris/format';
import type { Holiday } from '@/lib/hris/types';
import {
  deleteHolidayAction,
  generateNationalAction,
  type HolidayActionState,
  importHolidaysAction,
  saveHolidayAction,
} from './actions';

const TYPE_TONE = {
  NATIONAL: 'danger',
  COLLECTIVE_LEAVE: 'warning',
  COMPANY: 'info',
} as const;

const TYPE_OPTIONS = Object.values(HolidayType).map((value) => ({
  value,
  label: HOLIDAY_TYPE_LABEL[value],
}));

const WEEKDAY = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'UTC' });

const EXAMPLE = `# Format: YYYY-MM-DD;Nama hari libur;jenis (nasional / cuti bersama / perusahaan)
2027-02-06;Tahun Baru Imlek 2578 Kongzili
2027-03-09;Idulfitri 1448 H
2027-03-11;Cuti bersama Idulfitri;cuti bersama`;

export function HolidayManager({
  holidays,
  year,
  canManage,
  companyId,
}: {
  holidays: Holiday[];
  year: number;
  canManage: boolean;
  companyId?: string;
}) {
  const [editing, setEditing] = useState<Partial<Holiday> | null>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const byMonth = new Map<string, Holiday[]>();
  for (const h of holidays) {
    const key = h.date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), h]);
  }
  const counts = Object.values(HolidayType).map((t) => ({
    type: t,
    count: holidays.filter((h) => h.type === t).length,
  }));

  function report(result: HolidayActionState) {
    setMessage(
      result.error
        ? { type: 'error', text: result.error }
        : { type: 'success', text: result.message ?? 'Selesai.' },
    );
  }

  function generate() {
    startTransition(async () => report(await generateNationalAction(year, companyId)));
  }

  function remove(h: Holiday) {
    if (!window.confirm(`Hapus hari libur "${h.name}" (${formatDate(h.date)})?`)) return;
    startTransition(async () => report(await deleteHolidayAction(h.id)));
  }

  return (
    <div className="space-y-4">
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex flex-wrap gap-2 text-sm">
          {counts.map((c) => (
            <Badge key={c.type} tone={TYPE_TONE[c.type]}>
              {HOLIDAY_TYPE_LABEL[c.type]}: {c.count}
            </Badge>
          ))}
        </p>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={generate}>
              Isi libur nasional {year}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
              Impor daftar
            </Button>
            <Button size="sm" onClick={() => setEditing({ date: `${year}-01-01` })}>
              Tambah hari libur
            </Button>
          </div>
        ) : null}
      </div>
      {canManage ? (
        <p className="text-muted-foreground text-xs">
          &quot;Isi libur nasional&quot; hanya menambahkan libur bertanggal pasti (Tahun Baru,
          Paskah, Kenaikan, Hari Buruh, Pancasila, Kemerdekaan, Natal). Libur Hijriah, Imlek, Nyepi,
          Waisak, dan cuti bersama mengikuti SKB 3 Menteri — tambahkan lewat &quot;Impor
          daftar&quot;.
        </p>
      ) : null}

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Hari</TableHead>
              <TableHead>Nama</TableHead>
              <TableHead>Jenis</TableHead>
              {canManage ? <TableHead className="text-right">Aksi</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {holidays.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-muted-foreground text-center">
                  Belum ada hari libur pada tahun {year}.
                </TableCell>
              </TableRow>
            ) : (
              [...byMonth.entries()].flatMap(([monthKey, items]) => [
                <TableRow key={monthKey} className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={5} className="py-1.5 text-xs font-semibold capitalize">
                    {MONTH.format(new Date(`${monthKey}-01T00:00:00Z`))}
                  </TableCell>
                </TableRow>,
                ...items.map((h) => {
                  const date = new Date(`${h.date}T00:00:00Z`);
                  const weekend = [0, 6].includes(date.getUTCDay());
                  return (
                    <TableRow key={h.id}>
                      <TableCell>{formatDate(h.date)}</TableCell>
                      <TableCell className={weekend ? 'text-muted-foreground' : ''}>
                        {WEEKDAY.format(date)}
                      </TableCell>
                      <TableCell className="font-medium">{h.name}</TableCell>
                      <TableCell>
                        <Badge tone={TYPE_TONE[h.type]}>{HOLIDAY_TYPE_LABEL[h.type]}</Badge>
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                            onClick={() => setEditing(h)}
                          >
                            Ubah
                          </button>
                          <button
                            type="button"
                            className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                            disabled={pending}
                            onClick={() => remove(h)}
                          >
                            Hapus
                          </button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                }),
              ])
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          {editing ? (
            <HolidayForm
              key={editing.id ?? 'new'}
              holiday={editing}
              companyId={companyId}
              onDone={(text) => {
                setEditing(null);
                setMessage({ type: 'success', text });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent className="max-w-2xl">
          {importing ? (
            <ImportForm
              companyId={companyId}
              onDone={(text) => {
                setImporting(false);
                setMessage({ type: 'success', text });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HolidayForm({
  holiday,
  companyId,
  onDone,
}: {
  holiday: Partial<Holiday>;
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState<HolidayActionState | null, FormData>(
    saveHolidayAction,
    null,
  );
  useEffect(() => {
    if (state?.ok) onDone(state.message ?? 'Tersimpan.');
  }, [state, onDone]);
  return (
    <form action={action} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{holiday.id ? 'Ubah hari libur' : 'Tambah hari libur'}</DialogTitle>
        <DialogDescription>Satu tanggal hanya boleh memiliki satu hari libur.</DialogDescription>
      </DialogHeader>
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
      {holiday.id ? <input type="hidden" name="id" value={holiday.id} /> : null}
      {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
      <FormField
        name="date"
        type="date"
        label="Tanggal"
        required
        defaultValue={holiday.date}
        errors={state?.fieldErrors?.date}
      />
      <FormField
        name="name"
        label="Nama"
        required
        defaultValue={holiday.name}
        errors={state?.fieldErrors?.name}
      />
      <SelectField
        name="type"
        label="Jenis"
        defaultValue={holiday.type ?? HolidayType.NATIONAL}
        options={TYPE_OPTIONS}
        errors={state?.fieldErrors?.type}
      />
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Menyimpan…' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ImportForm({
  companyId,
  onDone,
}: {
  companyId?: string;
  onDone: (message: string) => void;
}) {
  const [text, setText] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const preview = parseHolidayText(text);

  function submit() {
    startTransition(async () => {
      const result = await importHolidaysAction({ text, overwrite, companyId });
      if (result.ok) onDone(result.message ?? 'Impor selesai.');
      else setError(result.error ?? 'Impor gagal.');
    });
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Impor daftar hari libur</DialogTitle>
        <DialogDescription>
          Tempel daftar dari SKB 3 Menteri atau spreadsheet: satu baris satu hari, kolom dipisah
          titik koma, tab, atau koma.
        </DialogDescription>
      </DialogHeader>
      {error ? <FormMessage type="error">{error}</FormMessage> : null}
      <label htmlFor="holiday-text" className="sr-only">
        Daftar hari libur
      </label>
      <Textarea
        id="holiday-text"
        rows={10}
        value={text}
        placeholder={EXAMPLE}
        onChange={(e) => setText(e.target.value)}
        className="font-mono text-xs"
      />
      <p className="text-sm" role="status">
        Terbaca <strong>{preview.holidays.length}</strong> hari libur
        {preview.errors.length ? (
          <span className="text-destructive">
            {' '}
            · {preview.errors.length} baris salah (baris{' '}
            {preview.errors.map((e) => e.line).join(', ')})
          </span>
        ) : null}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={overwrite}
          onChange={(e) => setOverwrite(e.target.checked)}
        />
        Timpa nama/jenis bila tanggal sudah ada
      </label>
      <DialogFooter>
        <Button
          type="submit"
          disabled={pending || preview.holidays.length === 0 || preview.errors.length > 0}
        >
          {pending ? 'Mengimpor…' : `Impor ${preview.holidays.length} hari libur`}
        </Button>
      </DialogFooter>
    </form>
  );
}
