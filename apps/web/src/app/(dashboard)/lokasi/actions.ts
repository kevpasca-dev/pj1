'use server';

import {
  createWorkLocationSchema,
  geofenceCheckSchema,
  updateWorkLocationSchema,
} from '@hris/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { apiFetch, getSession } from '@/lib/auth/session';

export interface LocationActionState {
  ok?: boolean;
  id?: string;
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
}

export interface GeofenceDecision {
  accepted: boolean;
  reason: 'OK' | 'OUTSIDE_AREA' | 'LOW_ACCURACY' | 'ACCURACY_UNKNOWN';
  message: string;
  distanceM: number;
  outsideByM: number;
  accuracyM: number | null;
  maxAccuracyM: number;
}

const uuid = z.string().uuid();

async function session() {
  const current = await getSession();
  if (!current) redirect('/login');
  return current;
}

export interface LocationInput {
  id?: string;
  companyId?: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radiusM: string;
  polygon: [number, number][] | null;
  timezone: string;
  isActive: boolean;
}

export async function saveLocationAction(input: LocationInput): Promise<LocationActionState> {
  const current = await session();
  const id = input.id;
  if (id && !uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const values = {
    name: input.name,
    address: input.address,
    latitude: input.latitude,
    longitude: input.longitude,
    radiusM: input.radiusM,
    polygon: input.polygon && input.polygon.length ? input.polygon : null,
    timezone: input.timezone || null,
    isActive: input.isActive,
  };
  const parsed = id
    ? updateWorkLocationSchema.safeParse(values)
    : createWorkLocationSchema.safeParse({ ...values, companyId: input.companyId || undefined });
  if (!parsed.success) {
    return {
      error: 'Periksa kembali isian Anda.',
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const result = await apiFetch<{ id: string }>(
    id ? `/work-locations/${id}` : '/work-locations',
    { method: id ? 'PATCH' : 'POST', body: parsed.data },
    current,
  );
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true, id: result.data.id };
}

export async function deleteLocationAction(id: string): Promise<LocationActionState> {
  const current = await session();
  if (!uuid.safeParse(id).success) return { error: 'ID tidak valid' };
  const result = await apiFetch(`/work-locations/${id}`, { method: 'DELETE' }, current);
  if (!result.ok) return { error: result.error.message };
  refresh();
  return { ok: true };
}

/** Uji koordinat (mis. posisi GPS perangkat) terhadap geofence yang tersimpan di server. */
export async function checkGeofenceAction(
  id: string,
  point: { latitude: number; longitude: number; accuracy?: number },
): Promise<{ data?: GeofenceDecision; error?: string }> {
  const current = await session();
  const parsed = geofenceCheckSchema.safeParse(point);
  if (!uuid.safeParse(id).success || !parsed.success) return { error: 'Data tidak valid' };
  const result = await apiFetch<GeofenceDecision>(
    `/work-locations/${id}/geofence-check`,
    { method: 'POST', body: parsed.data },
    current,
  );
  return result.ok ? { data: result.data } : { error: result.error.message };
}
