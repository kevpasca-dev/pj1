'use client';

import { ATTENDANCE_STATUS_LABEL } from '@hris/shared';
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
import { useActionState, useEffect, useState, useTransition } from 'react';
import { SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { formatDays } from '@/lib/hris/requests-ui';
import type { LeaveBalanceItem, LeaveTypeItem } from '@/lib/hris/types';
import {
  adjustBalanceAction,
  deleteLeaveTypeAction,
  generateBalancesAction,
  type RequestActionState,
  saveLeaveTypeAction,
} from '../pengajuan/actions';

const STATUS_OPTIONS = (['LEAVE', 'PERMIT', 'SICK', 'BUSINESS_TRIP'] as const).map((value) => ({
  value,
  label: ATTENDANCE_STATUS_LABEL[value],
}));

function Check({
  name,
  label,
  defaultChecked,
}: {
  name: string;
  label: string;
  defaultChecked?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-4" />
      {label}
    </label>
  );
}

/** Tambah/ubah jenis cuti (T-07.01 di UI HR). */
export function LeaveTypeDialog({
  type,
  companyId,
}: {
  type?: LeaveTypeItem;
  companyId?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<RequestActionState | null, FormData>(
    async (prev, formData) => {
      const result = await saveLeaveTypeAction(prev, formData);
      if (result.ok) setOpen(false);
      return result;
    },
    null,
  );
  const errors = state?.fieldErrors;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={type ? 'outline' : 'default'}>
          {type ? 'Ubah' : 'Tambah jenis cuti'}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{type ? `Ubah ${type.name}` : 'Jenis cuti baru'}</DialogTitle>
          <DialogDescription>
            Kosongkan kuota untuk jenis tanpa batas (mis. sakit dengan surat dokter).
          </DialogDescription>
        </DialogHeader>
        <form action={formAction} className="space-y-3" noValidate>
          {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
          {type ? <input type="hidden" name="id" value={type.id} /> : null}
          {!type && companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}
          <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
            <FormField
              name="code"
              label="Kode"
              defaultValue={type?.code}
              disabled={!!type}
              required={!type}
              maxLength={20}
              errors={errors?.code}
            />
            <FormField
              name="name"
              label="Nama"
              defaultValue={type?.name}
              required
              errors={errors?.name}
            />
          </div>
          <SelectField
            name="attendanceStatus"
            label="Status absensi saat disetujui"
            defaultValue={type?.attendanceStatus ?? 'LEAVE'}
            options={STATUS_OPTIONS}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              name="annualQuota"
              label="Kuota per tahun (hari)"
              inputMode="decimal"
              defaultValue={type?.annualQuota ?? ''}
              errors={errors?.annualQuota}
            />
            <FormField
              name="carryOverMax"
              label="Maks. carry-over (hari)"
              inputMode="decimal"
              defaultValue={type?.carryOverMax ?? 0}
              errors={errors?.carryOverMax}
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Check
              name="accrueMonthly"
              label="Akrual bulanan"
              defaultChecked={type?.accrueMonthly}
            />
            <Check
              name="requiresAttachment"
              label="Wajib lampiran"
              defaultChecked={type?.requiresAttachment}
            />
            <Check name="isPaid" label="Dibayar" defaultChecked={type?.isPaid ?? true} />
            <Check
              name="allowNegative"
              label="Boleh saldo minus"
              defaultChecked={type?.allowNegative}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Batal
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? 'Menyimpan…' : 'Simpan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteLeaveTypeButton({ type }: { type: LeaveTypeItem }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Hapus jenis cuti ${type.name}? Riwayat pengajuan tetap tersimpan.`))
            return;
          startTransition(async () => {
            const result = await deleteLeaveTypeAction(type.id);
            setError(result.error ?? null);
          });
        }}
      >
        Hapus
      </Button>
      {error ? (
        <span role="alert" className="text-destructive text-xs">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** Penyesuaian saldo manual + riwayat ditampilkan di server. */
export function AdjustBalanceDialog({
  employee,
  balance,
  year,
}: {
  employee: { id: string; fullName: string };
  balance: LeaveBalanceItem;
  year: number;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<RequestActionState | null, FormData>(
    async (prev, formData) => {
      const result = await adjustBalanceAction(prev, formData);
      if (result.ok) setOpen(false);
      return result;
    },
    null,
  );
  const errors = state?.fieldErrors;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Sesuaikan ${balance.leaveType.name} ${employee.fullName}`}
        >
          ±
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Sesuaikan {balance.leaveType.name} — {employee.fullName}
          </DialogTitle>
          <DialogDescription>
            Sisa saat ini {formatDays(balance.available)} (tahun {year}). Isi angka positif untuk
            menambah, negatif untuk mengurangi.
          </DialogDescription>
        </DialogHeader>
        <form action={formAction} className="space-y-3" noValidate>
          {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
          <input type="hidden" name="employeeId" value={employee.id} />
          <input type="hidden" name="leaveTypeId" value={balance.leaveType.id} />
          <input type="hidden" name="year" value={year} />
          <FormField
            name="delta"
            label="Perubahan (hari)"
            inputMode="decimal"
            placeholder="mis. 2 atau -1,5"
            required
            errors={errors?.delta}
          />
          <TextareaField
            name="note"
            label="Alasan"
            required
            maxLength={500}
            placeholder="mis. kompensasi lembur hari libur"
            errors={errors?.note}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Batal
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? 'Menyimpan…' : 'Simpan'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GenerateBalancesButton({
  year,
  companyId,
}: {
  year: number;
  companyId?: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<RequestActionState | null>(null);
  useEffect(() => {
    if (!result?.ok) return;
    const timer = setTimeout(() => setResult(null), 6000);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          startTransition(async () =>
            setResult(await generateBalancesAction(year, companyId ?? undefined)),
          )
        }
      >
        {pending ? 'Memproses…' : `Generate saldo ${year}`}
      </Button>
      {result ? (
        <span
          role={result.error ? 'alert' : 'status'}
          className={`text-xs ${result.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}`}
        >
          {result.error ?? result.message}
        </span>
      ) : null}
    </div>
  );
}
