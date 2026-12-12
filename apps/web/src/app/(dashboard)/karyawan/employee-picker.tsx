'use client';

import { Input, Label } from '@hris/ui';
import { useEffect, useId, useState } from 'react';

interface Option {
  id: string;
  fullName: string;
  employeeNo: string;
}

/**
 * Pilih karyawan (mis. atasan) dengan pencarian ke API lewat BFF.
 * Nilai terpilih dikirim lewat input tersembunyi `name`.
 */
export function EmployeePicker({
  name,
  label,
  initial,
  excludeId,
  companyId,
  errors,
}: {
  name: string;
  label: string;
  initial: Option | null;
  excludeId?: string;
  companyId?: string;
  errors?: string[];
}) {
  const id = useId();
  const [selected, setSelected] = useState<Option | null>(initial);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ pageSize: '10', search: query });
      if (companyId) params.set('companyId', companyId);
      try {
        const res = await fetch(`/bff/employees?${params}`, { signal: controller.signal });
        const json = (await res.json()) as { success: boolean; data?: Option[] };
        setOptions((json.data ?? []).filter((o) => o.id !== excludeId));
      } catch {
        // dibatalkan / jaringan: biarkan daftar lama
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, excludeId, companyId]);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <input type="hidden" name={name} value={selected?.id ?? ''} />
      {selected ? (
        <div className="flex h-10 items-center justify-between rounded-md border px-3 text-sm">
          <span className="truncate">
            {selected.fullName}{' '}
            <span className="text-muted-foreground">({selected.employeeNo})</span>
          </span>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground text-xs"
            onClick={() => {
              setSelected(null);
              setOpen(true);
            }}
          >
            Ganti
          </button>
        </div>
      ) : (
        <div className="relative">
          <Input
            id={id}
            value={query}
            placeholder="Ketik nama atau NIK…"
            autoComplete="off"
            role="combobox"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-invalid={errors?.length ? true : undefined}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => setQuery(e.target.value)}
          />
          {open && options.length > 0 ? (
            <ul
              id={`${id}-list`}
              role="listbox"
              className="bg-background absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border shadow-lg"
            >
              {options.map((o) => (
                <li key={o.id} role="option" aria-selected={false}>
                  <button
                    type="button"
                    className="hover:bg-muted w-full px-3 py-2 text-left text-sm"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSelected(o);
                      setOpen(false);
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
      )}
      {errors?.length ? <p className="text-destructive text-xs">{errors[0]}</p> : null}
    </div>
  );
}
