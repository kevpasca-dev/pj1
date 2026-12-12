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
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { EmployeeMultiPicker, type EmployeeOption } from '@/components/employee-multi-picker';
import { Badge, SelectField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import { formatDate } from '@/lib/hris/format';
import type { ScheduleAssignment, WorkSchedule } from '@/lib/hris/types';
import {
  createAssignmentAction,
  deleteScheduleItemAction,
  endAssignmentAction,
  type ScheduleActionState,
} from './actions';

export function AssignmentManager({
  schedules,
  departments,
  assignments,
  pagination,
  pageHref,
  companyId,
  today,
}: {
  schedules: WorkSchedule[];
  departments: { value: string; label: string }[];
  assignments: ScheduleAssignment[];
  pagination: { page: number; totalPages: number; total: number };
  pageHref: { prev: string | null; next: string | null };
  companyId?: string;
  today: string;
}) {
  const [target, setTarget] = useState<'employees' | 'department'>('employees');
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [form, setForm] = useState({
    scheduleId: schedules[0]?.id ?? '',
    departmentId: '',
    includeSubDepartments: true,
    startDate: today,
    endDate: '',
    cycleAnchorDate: '',
  });
  const [state, setState] = useState<ScheduleActionState | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const schedule = schedules.find((s) => s.id === form.scheduleId);
  const errors = state?.fieldErrors;

  function submit() {
    startTransition(async () => {
      const result = await createAssignmentAction({
        ...form,
        target,
        employeeIds: employees.map((e) => e.id),
      });
      setState(result);
      if (result.ok) {
        setMessage({ type: 'success', text: result.message ?? 'Tersimpan.' });
        setEmployees([]);
      }
    });
  }

  function endAssignment(a: ScheduleAssignment) {
    const value = window.prompt(
      `Tanggal selesai penugasan "${a.schedule.name}" untuk ${a.employee.fullName} (YYYY-MM-DD, kosong = tanpa batas):`,
      a.endDate ?? today,
    );
    if (value === null) return;
    startTransition(async () => {
      const result = await endAssignmentAction(a.id, value.trim());
      setMessage(
        result.ok
          ? { type: 'success', text: result.message ?? 'Tersimpan.' }
          : {
              type: 'error',
              text: result.fieldErrors?.endDate?.[0] ?? result.error ?? 'Gagal menyimpan.',
            },
      );
    });
  }

  function remove(a: ScheduleAssignment) {
    if (!window.confirm(`Hapus penugasan "${a.schedule.name}" untuk ${a.employee.fullName}?`))
      return;
    startTransition(async () => {
      const result = await deleteScheduleItemAction('schedule-assignments', a.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: 'Penugasan dihapus.' },
      );
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Tugaskan jadwal</CardTitle>
          <CardDescription>
            Penugasan baru menimpa penugasan lama yang beririsan pada rentang tanggal yang sama.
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
            <SelectField
              name="scheduleId"
              label="Pola jadwal"
              value={form.scheduleId}
              onChange={(e) => setForm({ ...form, scheduleId: e.target.value })}
              options={schedules.map((s) => ({
                value: s.id,
                label: `${s.name} (${s.cycleDays === 7 ? 'mingguan' : `rotasi ${s.cycleDays} hari`})`,
              }))}
              errors={errors?.scheduleId}
            />
            <div role="radiogroup" aria-label="Target penugasan" className="flex gap-2">
              {(
                [
                  ['employees', 'Karyawan tertentu'],
                  ['department', 'Satu departemen'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={target === value}
                  className={`rounded-md border px-3 py-1.5 text-sm ${target === value ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}
                  onClick={() => setTarget(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {target === 'employees' ? (
              <EmployeeMultiPicker
                label="Karyawan"
                value={employees}
                onChange={setEmployees}
                companyId={companyId}
                max={500}
                errors={errors?.employeeIds}
              />
            ) : (
              <>
                <SelectField
                  name="departmentId"
                  label="Departemen"
                  placeholder="— Pilih departemen —"
                  value={form.departmentId}
                  onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                  options={departments}
                  errors={errors?.departmentId}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.includeSubDepartments}
                    onChange={(e) => setForm({ ...form, includeSubDepartments: e.target.checked })}
                  />
                  Termasuk sub-departemen
                </label>
              </>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                name="startDate"
                type="date"
                label="Mulai"
                required
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                errors={errors?.startDate}
              />
              <FormField
                name="endDate"
                type="date"
                label="Selesai"
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                errors={errors?.endDate}
                hint="Kosong = tanpa batas."
              />
            </div>
            {schedule && schedule.cycleDays !== 7 ? (
              <FormField
                name="cycleAnchorDate"
                type="date"
                label="Tanggal acuan hari ke-1 rotasi"
                value={form.cycleAnchorDate}
                onChange={(e) => setForm({ ...form, cycleAnchorDate: e.target.value })}
                errors={errors?.cycleAnchorDate}
                hint="Kosong = tanggal mulai. Isi agar rotasi tim yang sama tetap sinkron."
              />
            ) : errors?.cycleAnchorDate ? (
              <p className="text-destructive text-xs">{errors.cycleAnchorDate[0]}</p>
            ) : null}
            <Button type="submit" disabled={pending || schedules.length === 0}>
              {pending ? 'Menyimpan…' : 'Tugaskan'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle className="text-base">Penugasan</CardTitle>
          <CardDescription>{pagination.total} penugasan</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Karyawan</TableHead>
                  <TableHead>Pola</TableHead>
                  <TableHead>Berlaku</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assignments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground text-center">
                      Belum ada penugasan.
                    </TableCell>
                  </TableRow>
                ) : (
                  assignments.map((a) => {
                    const active = a.startDate <= today && (!a.endDate || a.endDate >= today);
                    return (
                      <TableRow key={a.id}>
                        <TableCell>
                          <Link
                            href={`/karyawan/${a.employee.id}`}
                            className="font-medium hover:underline"
                          >
                            {a.employee.fullName}
                          </Link>
                          <span className="text-muted-foreground block text-xs">
                            {a.employee.employeeNo}
                          </span>
                        </TableCell>
                        <TableCell>{a.schedule.name}</TableCell>
                        <TableCell>
                          {formatDate(a.startDate)} –{' '}
                          {a.endDate ? formatDate(a.endDate) : 'seterusnya'}{' '}
                          {active ? <Badge tone="success">Aktif</Badge> : null}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                            disabled={pending}
                            onClick={() => endAssignment(a)}
                          >
                            Atur selesai
                          </button>
                          <button
                            type="button"
                            className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                            disabled={pending}
                            onClick={() => remove(a)}
                          >
                            Hapus
                          </button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          {pagination.totalPages > 1 ? (
            <nav className="flex items-center justify-between text-sm" aria-label="Halaman">
              <span className="text-muted-foreground">
                Halaman {pagination.page} dari {pagination.totalPages}
              </span>
              <div className="flex gap-2">
                {pageHref.prev ? (
                  <Link
                    href={pageHref.prev}
                    className="hover:bg-accent rounded-md border px-3 py-1"
                  >
                    Sebelumnya
                  </Link>
                ) : null}
                {pageHref.next ? (
                  <Link
                    href={pageHref.next}
                    className="hover:bg-accent rounded-md border px-3 py-1"
                  >
                    Berikutnya
                  </Link>
                ) : null}
              </div>
            </nav>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
