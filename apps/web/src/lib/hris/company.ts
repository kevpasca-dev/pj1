import type { Session } from '@/lib/auth/session';
import { apiFetch } from '@/lib/auth/session';
import type { Company, Lookups } from './types';

/**
 * Perusahaan aktif untuk halaman: pengguna biasa → perusahaannya sendiri;
 * Super Admin pusat → `?companyId=` atau perusahaan pertama.
 */
export async function resolvePageCompany(session: Session, requested?: string) {
  if (session.claims.cmp) return { companyId: session.claims.cmp, companies: [] as Company[] };
  const result = await apiFetch<Company[]>('/companies', {}, session);
  const companies = result.ok ? result.data : [];
  const companyId = companies.find((c) => c.id === requested)?.id ?? companies[0]?.id ?? null;
  return { companyId, companies };
}

export async function fetchLookups(
  session: Session,
  companyId: string | null,
): Promise<Lookups | null> {
  if (!companyId) return null;
  const query = session.claims.cmp ? '' : `?companyId=${companyId}`;
  const result = await apiFetch<Lookups>(`/organization/lookups${query}`, {}, session);
  return result.ok ? result.data : null;
}

/** Nama departemen dengan indentasi sesuai kedalaman pohon (untuk dropdown). */
export function departmentOptions(departments: Lookups['departments']) {
  const children = new Map<string | null, Lookups['departments']>();
  const ids = new Set(departments.map((d) => d.id));
  for (const d of departments) {
    const parent = d.parentId && ids.has(d.parentId) ? d.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), d]);
  }
  const options: { value: string; label: string }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const d of (children.get(parent) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name, 'id'),
    )) {
      options.push({ value: d.id, label: `${' '.repeat(depth)}${d.name} (${d.code})` });
      if (depth < 20) walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return options;
}
