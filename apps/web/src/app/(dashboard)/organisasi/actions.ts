'use server';

import {
  createDepartmentSchema,
  createPositionSchema,
  updateDepartmentSchema,
  updatePositionSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';

export interface OrgActionState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

const uuid = z.string().uuid();

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export async function saveDepartmentAction(
  _prev: OrgActionState | null,
  formData: FormData,
): Promise<OrgActionState> {
  const current = await session();
  const id = text(formData, 'id');
  const input = {
    name: text(formData, 'name'),
    code: text(formData, 'code'),
    parentId: text(formData, 'parentId') || null,
    companyId: text(formData, 'companyId') || undefined,
  };
  const parsed = id
    ? updateDepartmentSchema.safeParse(input)
    : createDepartmentSchema.safeParse(input);
  if (!parsed.success)
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };

  const body: Record<string, unknown> = { ...parsed.data };
  if (id) delete body.companyId;
  const result = await apiFetch(
    id ? `/departments/${id}` : '/departments',
    { method: id ? 'PATCH' : 'POST', body },
    current,
  );
  if (!result.ok) {
    const field =
      result.error.code === 'DEPARTMENT_CODE_TAKEN'
        ? 'code'
        : result.error.code === 'DEPARTMENT_CYCLE'
          ? 'parentId'
          : null;
    return {
      error: result.error.message,
      fieldErrors: field ? { [field]: [result.error.message] } : undefined,
    };
  }
  refresh();
  return { ok: true };
}

export async function savePositionAction(
  _prev: OrgActionState | null,
  formData: FormData,
): Promise<OrgActionState> {
  const current = await session();
  const id = text(formData, 'id');
  const input = {
    name: text(formData, 'name'),
    level: Number(text(formData, 'level') || 1),
    companyId: text(formData, 'companyId') || undefined,
  };
  const parsed = id ? updatePositionSchema.safeParse(input) : createPositionSchema.safeParse(input);
  if (!parsed.success)
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };

  const body: Record<string, unknown> = { ...parsed.data };
  if (id) delete body.companyId;
  const result = await apiFetch(
    id ? `/positions/${id}` : '/positions',
    { method: id ? 'PATCH' : 'POST', body },
    current,
  );
  if (!result.ok) {
    return {
      error: result.error.message,
      fieldErrors:
        result.error.code === 'POSITION_NAME_TAKEN' ? { name: [result.error.message] } : undefined,
    };
  }
  refresh();
  return { ok: true };
}

export async function deleteOrgItemAction(
  kind: 'departments' | 'positions',
  id: string,
): Promise<OrgActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success || !['departments', 'positions'].includes(kind))
    return { error: 'Data tidak valid' };
  const result = await apiFetch(`/${kind}/${id}`, { method: 'DELETE' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true };
}
