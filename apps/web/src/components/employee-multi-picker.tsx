'use client';

import { Input, Label } from '@hris/ui';
import { useEffect, useId, useState } from 'react';

export interface EmployeeOption {
  id: string;
  fullName: string;
  employeeNo: string;
}

/**
 * Pilih beberapa karyawan dengan pencarian ke API lewat BFF (`/bff/employees`).
 * Komponen terkendali: pemilik menyimpan daftar terpilih.
 */
export function EmployeeMultiPicker({
  label,
  value,
  onChange,
  companyId,
  errors,
  max = 200,
}: {
  label: string;
  value: EmployeeOption[];
  onChange: (next: EmployeeOption[]) => void;
  companyId?: string;
  errors?: string[];
  max?: number;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<EmployeeOption[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ pageSize: '10', search: query });
      if (companyId) params.set('companyId', companyId);
      try {
        const res = await fetch(`/bff/employees?${params}`, { signal: controller.signal });
        const json = (await res.json()) as { success: boolean; data?: EmployeeOption[] };
        setOptions(json.data ?? []);
      } catch {
        // dibatalkan / jaringan: biarkan daftar lama
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, companyId]);

  const chosen = new Set(value.map((v) => v.id));
  const available = options.filter((o) => !chosen.has(o.id));

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Karyawan terpilih">
          {value.map((v) => (
            <li
              key={v.id}
              className="bg-muted flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs"
            >
              {v.fullName}
              <button
                type="button"
                className="hover:bg-background rounded-full px-1.5"
                aria-label={`Hapus ${v.fullName}`}
                onClick={() => onChange(value.filter((x) => x.id !== v.id))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative">
        <Input
          id={id}
          value={query}
          placeholder={value.length >= max ? `Maksimal ${max} karyawan` : 'Ketik nama atau NIK…'}
          disabled={value.length >= max}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-invalid={errors?.length ? true : undefined}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => setQuery(e.target.value)}
        />
        {open && available.length > 0 ? (
          <ul
            id={`${id}-list`}
            role="listbox"
            className="bg-background absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border shadow-lg"
          >
            {available.map((o) => (
              <li key={o.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="hover:bg-muted w-full px-3 py-2 text-left text-sm"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange([...value, o]);
                    setQuery('');
                  }}
                >
                  {o.fullName} <span className="text-muted-foreground">({o.employeeNo})</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {errors?.length ? <p className="text-destructive text-xs">{errors[0]}</p> : null}
    </div>
  );
}
