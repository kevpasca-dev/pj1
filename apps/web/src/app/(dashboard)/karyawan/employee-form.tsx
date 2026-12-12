'use client';

import { EMPLOYMENT_STATUS_LABEL, EmploymentStatus, GENDER_LABEL, Gender } from '@hris/shared';
import { Button, Card, CardContent, cn } from '@hris/ui';
import Link from 'next/link';
import { type ReactNode, useActionState, useState } from 'react';
import { SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { EmployeeDetail, Lookups } from '@/lib/hris/types';
import { type ActionState, createEmployeeAction, updateEmployeeAction } from './actions';
import { EmployeePicker } from './employee-picker';

type Tab = 'pribadi' | 'kepegawaian' | 'dokumen';

const TAB_FIELDS: Record<Exclude<Tab, 'dokumen'>, string[]> = {
  pribadi: ['employeeNo', 'fullName', 'email', 'phone', 'birthDate', 'gender', 'address'],
  kepegawaian: [
    'joinDate',
    'employmentStatus',
    'departmentId',
    'positionId',
    'managerId',
    'workLocationId',
    'roleId',
  ],
};

interface Props {
  mode: 'create' | 'edit';
  lookups: Lookups;
  departmentOptions: { value: string; label: string }[];
  employee?: EmployeeDetail;
  /** Diisi untuk Super Admin pusat. */
  companyId?: string;
  canCreateAccount: boolean;
  documents?: ReactNode;
}

export function EmployeeForm({
  mode,
  lookups,
  departmentOptions,
  employee,
  companyId,
  canCreateAccount,
  documents,
}: Props) {
  const action = mode === 'create' ? createEmployeeAction : updateEmployeeAction;
  const [state, formAction, pending] = useActionState<ActionState | null, FormData>(action, null);
  const [tab, setTab] = useState<Tab>('pribadi');
  const [createAccount, setCreateAccount] = useState(state?.values?.createAccount === 'on');

  const v = (key: string, fallback?: string | null) => state?.values?.[key] ?? fallback ?? '';
  const err = (key: string) => state?.fieldErrors?.[key];
  const tabHasError = (t: Exclude<Tab, 'dokumen'>) => TAB_FIELDS[t].some((f) => err(f)?.length);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'pribadi', label: 'Data pribadi' },
    { id: 'kepegawaian', label: 'Kepegawaian' },
    { id: 'dokumen', label: 'Dokumen' },
  ];

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Bagian form" className="flex gap-1 border-b">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
              tab === t.id
                ? 'border-primary text-foreground'
                : 'text-muted-foreground hover:text-foreground border-transparent',
            )}
          >
            {t.label}
            {t.id !== 'dokumen' && tabHasError(t.id) ? (
              <span className="text-destructive ml-1" aria-label="ada kesalahan">
                •
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}

      {/* Satu form untuk dua tab pertama; panel tersembunyi tetap ikut terkirim. */}
      <form action={formAction} noValidate className={cn(tab === 'dokumen' && 'hidden')}>
        {employee ? <input type="hidden" name="id" value={employee.id} /> : null}
        {companyId ? <input type="hidden" name="companyId" value={companyId} /> : null}

        <Card>
          <CardContent className="pt-6">
            <div
              role="tabpanel"
              id="panel-pribadi"
              aria-labelledby="tab-pribadi"
              hidden={tab !== 'pribadi'}
              className="grid gap-4 sm:grid-cols-2"
            >
              <FormField
                name="employeeNo"
                label="NIK"
                required
                defaultValue={v('employeeNo', employee?.employeeNo)}
                errors={err('employeeNo')}
                hint="Huruf, angka, titik, strip. Otomatis huruf besar."
              />
              <FormField
                name="fullName"
                label="Nama lengkap"
                required
                defaultValue={v('fullName', employee?.fullName)}
                errors={err('fullName')}
              />
              <FormField
                name="email"
                type="email"
                label="Email"
                defaultValue={v('email', employee?.email)}
                errors={err('email')}
              />
              <FormField
                name="phone"
                type="tel"
                label="Telepon"
                defaultValue={v('phone', employee?.phone)}
                errors={err('phone')}
              />
              <FormField
                name="birthDate"
                type="date"
                label="Tanggal lahir"
                defaultValue={v('birthDate', employee?.birthDate)}
                errors={err('birthDate')}
              />
              <SelectField
                name="gender"
                label="Jenis kelamin"
                placeholder="— Pilih —"
                defaultValue={v('gender', employee?.gender)}
                options={Object.values(Gender).map((g) => ({ value: g, label: GENDER_LABEL[g] }))}
                errors={err('gender')}
              />
              <div className="sm:col-span-2">
                <TextareaField
                  name="address"
                  label="Alamat"
                  rows={3}
                  defaultValue={v('address', employee?.address)}
                  errors={err('address')}
                />
              </div>
            </div>

            <div
              role="tabpanel"
              id="panel-kepegawaian"
              aria-labelledby="tab-kepegawaian"
              hidden={tab !== 'kepegawaian'}
              className="grid gap-4 sm:grid-cols-2"
            >
              <FormField
                name="joinDate"
                type="date"
                label="Tanggal masuk"
                required
                defaultValue={v('joinDate', employee?.joinDate)}
                errors={err('joinDate')}
              />
              <SelectField
                name="employmentStatus"
                label="Status kepegawaian"
                defaultValue={v('employmentStatus', employee?.employmentStatus ?? 'PERMANENT')}
                options={Object.values(EmploymentStatus).map((s) => ({
                  value: s,
                  label: EMPLOYMENT_STATUS_LABEL[s],
                }))}
                errors={err('employmentStatus')}
              />
              <SelectField
                name="departmentId"
                label="Departemen"
                placeholder="— Tanpa departemen —"
                defaultValue={v('departmentId', employee?.department?.id)}
                options={departmentOptions}
                errors={err('departmentId')}
              />
              <SelectField
                name="positionId"
                label="Jabatan"
                placeholder="— Tanpa jabatan —"
                defaultValue={v('positionId', employee?.position?.id)}
                options={lookups.positions.map((p) => ({ value: p.id, label: p.name }))}
                errors={err('positionId')}
              />
              <EmployeePicker
                name="managerId"
                label="Atasan langsung"
                initial={employee?.manager ?? null}
                excludeId={employee?.id}
                companyId={companyId}
                errors={err('managerId')}
              />
              <SelectField
                name="workLocationId"
                label="Lokasi kerja"
                placeholder="— Belum ditentukan —"
                defaultValue={v('workLocationId', employee?.workLocation?.id)}
                options={lookups.workLocations.map((l) => ({ value: l.id, label: l.name }))}
                errors={err('workLocationId')}
              />
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  name="allowRemote"
                  defaultChecked={
                    state?.values ? state.values.allowRemote === 'on' : employee?.allowRemote
                  }
                  className="mt-0.5 size-4"
                />
                <span>
                  Boleh absen di luar area kantor (WFH/remote)
                  <span className="text-muted-foreground block text-xs">
                    Absensi tetap memakai verifikasi wajah, tetapi tanpa batas geofence.
                  </span>
                </span>
              </label>

              {mode === 'create' && canCreateAccount ? (
                <div className="space-y-3 rounded-lg border p-4 sm:col-span-2">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="createAccount"
                      checked={createAccount}
                      onChange={(e) => setCreateAccount(e.target.checked)}
                      className="mt-0.5 size-4"
                    />
                    <span>
                      Buat akun login & kirim email undangan
                      <span className="text-muted-foreground block text-xs">
                        Karyawan menetapkan kata sandi sendiri lewat tautan di email. Email wajib
                        diisi.
                      </span>
                    </span>
                  </label>
                  {createAccount ? (
                    <SelectField
                      name="roleId"
                      label="Peran akun"
                      defaultValue={v(
                        'roleId',
                        lookups.roles.find((r) => r.code === 'EMPLOYEE')?.id,
                      )}
                      options={lookups.roles.map((r) => ({ value: r.id, label: r.name }))}
                      errors={err('roleId')}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <div className="mt-4 flex justify-end gap-2">
          <Link
            href={employee ? `/karyawan/${employee.id}` : '/karyawan'}
            className="hover:bg-accent inline-flex h-10 items-center rounded-md px-4 text-sm font-medium"
          >
            Batal
          </Link>
          <Button type="submit" disabled={pending}>
            {pending ? 'Menyimpan…' : mode === 'create' ? 'Simpan karyawan' : 'Simpan perubahan'}
          </Button>
        </div>
      </form>

      <div
        role="tabpanel"
        id="panel-dokumen"
        aria-labelledby="tab-dokumen"
        hidden={tab !== 'dokumen'}
      >
        {documents ?? (
          <Card>
            <CardContent className="text-muted-foreground pt-6 text-sm">
              Simpan data karyawan terlebih dahulu, lalu unggah dokumen (KTP, NPWP, kontrak, dll.)
              dari halaman ubah atau detail karyawan.
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
