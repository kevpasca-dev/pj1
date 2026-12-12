'use client';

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
} from '@hris/ui';
import { useState, useTransition } from 'react';
import { EmployeeMultiPicker, type EmployeeOption } from '@/components/employee-multi-picker';
import { FormField, FormMessage } from '@/components/form-field';
import { formatDate } from '@/lib/hris/format';
import type { RemoteWorkDay } from '@/lib/hris/types';
import {
  createRemoteDaysAction,
  deleteScheduleItemAction,
  type ScheduleActionState,
} from './actions';

/** Izin WFH/remote per tanggal (T-04.10). Izin permanen diatur di data karyawan. */
export function RemoteManager({
  days,
  monthLabel,
  canManage,
  companyId,
  today,
}: {
  days: RemoteWorkDay[];
  monthLabel: string;
  canManage: boolean;
  companyId?: string;
  today: string;
}) {
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [form, setForm] = useState({ startDate: today, endDate: today, reason: '' });
  const [state, setState] = useState<ScheduleActionState | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const errors = state?.fieldErrors;

  function submit() {
    startTransition(async () => {
      const result = await createRemoteDaysAction({
        ...form,
        employeeIds: employees.map((e) => e.id),
      });
      setState(result);
      if (result.ok) {
        setMessage({ type: 'success', text: result.message ?? 'Tersimpan.' });
        setEmployees([]);
        setForm((f) => ({ ...f, reason: '' }));
      }
    });
  }

  function remove(day: RemoteWorkDay) {
    if (!window.confirm(`Cabut izin WFH ${day.employee.fullName} pada ${formatDate(day.date)}?`))
      return;
    startTransition(async () => {
      const result = await deleteScheduleItemAction('remote-days', day.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: 'Izin WFH dicabut.' },
      );
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      {canManage ? (
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Izinkan WFH</CardTitle>
            <CardDescription>
              Pada tanggal ini absen boleh dari luar geofence. Untuk izin permanen, centang
              &quot;Absen remote&quot; di data karyawan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
              <EmployeeMultiPicker
                label="Karyawan"
                value={employees}
                onChange={setEmployees}
                companyId={companyId}
                errors={errors?.employeeIds}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  name="startDate"
                  type="date"
                  label="Dari"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                  errors={errors?.startDate}
                />
                <FormField
                  name="endDate"
                  type="date"
                  label="Sampai"
                  value={form.endDate}
                  onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                  errors={errors?.endDate}
                  hint="Maksimal 31 hari."
                />
              </div>
              <FormField
                name="reason"
                label="Alasan"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                errors={errors?.reason}
              />
              <Button type="submit" disabled={pending}>
                {pending ? 'Menyimpan…' : 'Simpan izin WFH'}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card className={canManage ? 'lg:col-span-3' : 'lg:col-span-5'}>
        <CardHeader>
          <CardTitle className="text-base">Izin WFH {monthLabel}</CardTitle>
          <CardDescription>{days.length} hari</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Karyawan</TableHead>
                  <TableHead>Alasan</TableHead>
                  {canManage ? <TableHead className="text-right">Aksi</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {days.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground text-center">
                      Tidak ada izin WFH pada bulan ini.
                    </TableCell>
                  </TableRow>
                ) : (
                  days.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell>{formatDate(d.date)}</TableCell>
                      <TableCell>
                        {d.employee.fullName}{' '}
                        <span className="text-muted-foreground text-xs">
                          ({d.employee.employeeNo})
                        </span>
                      </TableCell>
                      <TableCell>{d.reason ?? '—'}</TableCell>
                      {canManage ? (
                        <TableCell className="text-right">
                          <button
                            type="button"
                            className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                            disabled={pending}
                            onClick={() => remove(d)}
                          >
                            Cabut
                          </button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
