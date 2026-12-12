'use client';

import { evaluateGeofence, GEOFENCE_RADIUS_MAX, GEOFENCE_RADIUS_MIN } from '@hris/shared';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import dynamic from 'next/dynamic';
import { useRef, useState, useTransition } from 'react';
import { Badge, SelectField, TextareaField } from '@/components/fields';
import { FormField, FormMessage } from '@/components/form-field';
import type { WorkLocation } from '@/lib/hris/types';
import {
  checkGeofenceAction,
  deleteLocationAction,
  type GeofenceDecision,
  type LocationActionState,
  saveLocationAction,
} from './actions';
import type { MapMode } from './location-map';

// Leaflet butuh `window`: muat hanya di browser.
const LocationMap = dynamic(() => import('./location-map'), {
  ssr: false,
  loading: () => <div className="bg-muted h-full min-h-80 w-full animate-pulse rounded-lg" />,
});

const TIMEZONES = [
  { value: 'Asia/Jakarta', label: 'WIB — Asia/Jakarta' },
  { value: 'Asia/Makassar', label: 'WITA — Asia/Makassar' },
  { value: 'Asia/Jayapura', label: 'WIT — Asia/Jayapura' },
];

/** Default peta: Monas, Jakarta. */
const DEFAULT_CENTER = { latitude: -6.175392, longitude: 106.827153 };

interface Draft {
  id?: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radiusM: string;
  polygon: [number, number][];
  timezone: string;
  isActive: boolean;
}

const toDraft = (l: WorkLocation | null, defaultRadius: number): Draft =>
  l
    ? {
        id: l.id,
        name: l.name,
        address: l.address ?? '',
        latitude: String(l.latitude),
        longitude: String(l.longitude),
        radiusM: String(l.radiusM),
        polygon: l.polygon ?? [],
        timezone: l.timezone ?? '',
        isActive: l.isActive,
      }
    : {
        name: '',
        address: '',
        latitude: String(DEFAULT_CENTER.latitude),
        longitude: String(DEFAULT_CENTER.longitude),
        radiusM: String(defaultRadius),
        polygon: [],
        timezone: '',
        isActive: true,
      };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function LocationManager({
  locations,
  canManage,
  companyId,
  companyTimezone,
  defaultRadius,
}: {
  locations: WorkLocation[];
  canManage: boolean;
  companyId?: string;
  companyTimezone: string;
  defaultRadius: number;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(locations[0]?.id ?? null);
  const [focusKey, setFocusKey] = useState('init');
  const focusCounter = useRef(0);
  const refocus = (prefix: string) => setFocusKey(`${prefix}-${++focusCounter.current}`);
  const [mode, setMode] = useState<MapMode>('radius');
  const [testPoint, setTestPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const [state, setState] = useState<LocationActionState | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [gps, setGps] = useState<GeofenceDecision | null>(null);
  const [pending, startTransition] = useTransition();

  const selected = locations.find((l) => l.id === selectedId) ?? null;
  // Yang tampil di peta: draft yang sedang diedit, atau lokasi terpilih.
  const shown = draft ?? (selected ? toDraft(selected, defaultRadius) : null);
  const lat = Number(shown?.latitude);
  const lng = Number(shown?.longitude);
  const center =
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { latitude: lat, longitude: lng }
      : DEFAULT_CENTER;
  const radius = Math.min(
    GEOFENCE_RADIUS_MAX,
    Math.max(GEOFENCE_RADIUS_MIN, Number(shown?.radiusM) || defaultRadius),
  );
  const polygon = shown?.polygon ?? [];
  const testResult = testPoint
    ? evaluateGeofence({ ...center, radiusM: radius, polygon }, testPoint)
    : null;

  function edit(location: WorkLocation | null) {
    setDraft(toDraft(location, defaultRadius));
    setSelectedId(location?.id ?? null);
    setMode(location?.polygon?.length ? 'polygon' : 'radius');
    setState(null);
    setMessage(null);
    setTestPoint(null);
    setGps(null);
    refocus(`${location?.id ?? 'new'}`);
  }

  function select(location: WorkLocation) {
    setDraft(null);
    setSelectedId(location.id);
    setMode('test');
    setTestPoint(null);
    setGps(null);
    refocus(`${location.id}`);
  }

  function update(patch: Partial<Draft>) {
    setDraft((d) => (d ? { ...d, ...patch } : d));
  }

  function onMapClick(latitude: number, longitude: number) {
    if (draft && mode === 'radius') {
      update({ latitude: String(round6(latitude)), longitude: String(round6(longitude)) });
    } else if (draft && mode === 'polygon') {
      update({ polygon: [...draft.polygon, [round6(longitude), round6(latitude)]] });
    } else {
      setTestPoint({ latitude, longitude });
    }
  }

  function readMyPosition(target: 'center' | 'check') {
    if (!navigator.geolocation) {
      setMessage({ type: 'error', text: 'Browser tidak mendukung geolokasi.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (target === 'center') {
          update({ latitude: String(round6(latitude)), longitude: String(round6(longitude)) });
          refocus('gps');
          return;
        }
        if (!selected) return;
        setTestPoint({ latitude, longitude });
        startTransition(async () => {
          const result = await checkGeofenceAction(selected.id, { latitude, longitude, accuracy });
          if (result.error) setMessage({ type: 'error', text: result.error });
          else setGps(result.data ?? null);
        });
      },
      (error) =>
        setMessage({
          type: 'error',
          text:
            error.code === error.PERMISSION_DENIED
              ? 'Izin lokasi ditolak. Aktifkan izin lokasi di browser.'
              : 'Gagal membaca lokasi perangkat.',
        }),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  function save() {
    if (!draft) return;
    startTransition(async () => {
      const result = await saveLocationAction({
        ...draft,
        companyId,
        // Mode radius → poligon dihapus; poligon < 3 titik tidak disimpan.
        polygon: mode === 'polygon' && draft.polygon.length >= 3 ? draft.polygon : null,
      });
      setState(result);
      if (result.ok) {
        setMessage({
          type: 'success',
          text: draft.id ? 'Lokasi diperbarui.' : 'Lokasi ditambahkan.',
        });
        setDraft(null);
        setSelectedId(result.id ?? null);
        setMode('test');
      }
    });
  }

  function remove(location: WorkLocation) {
    if (!window.confirm(`Hapus lokasi "${location.name}"?`)) return;
    startTransition(async () => {
      const result = await deleteLocationAction(location.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: `"${location.name}" dihapus.` },
      );
      if (result.ok) {
        setSelectedId(null);
        setDraft(null);
      }
    });
  }

  const errors = state?.fieldErrors;

  return (
    <div className="space-y-4">
      {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Daftar lokasi</CardTitle>
              <CardDescription>{locations.length} lokasi</CardDescription>
            </div>
            {canManage ? (
              <Button size="sm" onClick={() => edit(null)} disabled={pending}>
                Tambah lokasi
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            {locations.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada lokasi kerja.</p>
            ) : (
              <ul className="space-y-2">
                {locations.map((l) => (
                  <li
                    key={l.id}
                    className={`rounded-lg border p-3 ${l.id === selectedId ? 'border-primary bg-primary/5' : ''}`}
                  >
                    <button
                      type="button"
                      className="w-full text-left"
                      onClick={() => select(l)}
                      aria-pressed={l.id === selectedId}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{l.name}</span>
                        {l.isActive ? null : <Badge tone="danger">Nonaktif</Badge>}
                        <Badge tone="info">
                          {l.polygon?.length
                            ? `Poligon ${l.polygon.length} titik`
                            : `Radius ${l.radiusM} m`}
                        </Badge>
                      </span>
                      {l.address ? (
                        <span className="text-muted-foreground block text-xs">{l.address}</span>
                      ) : null}
                      <span className="text-muted-foreground block text-xs">
                        {l.employeeCount} karyawan · {l.effectiveTimezone}
                        {l.timezone ? '' : ' (ikut perusahaan)'}
                      </span>
                    </button>
                    {canManage ? (
                      <div className="mt-2 flex gap-1">
                        <button
                          type="button"
                          className="hover:bg-accent rounded-md px-2 py-1 text-xs"
                          onClick={() => edit(l)}
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          className="text-destructive hover:bg-destructive/10 rounded-md px-2 py-1 text-xs"
                          disabled={pending}
                          onClick={() => remove(l)}
                        >
                          Hapus
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">
              {draft
                ? draft.id
                  ? `Ubah: ${draft.name}`
                  : 'Lokasi baru'
                : (selected?.name ?? 'Peta')}
            </CardTitle>
            <CardDescription>
              {draft
                ? mode === 'radius'
                  ? 'Klik peta untuk memindahkan titik pusat; atur radius di bawah.'
                  : 'Klik peta untuk menambah titik poligon (minimal 3).'
                : 'Klik peta untuk menguji apakah suatu titik berada di dalam area.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {draft ? (
              <div role="radiogroup" aria-label="Bentuk geofence" className="flex gap-2">
                {(['radius', 'polygon'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    className={`rounded-md border px-3 py-1.5 text-sm ${mode === m ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}
                    onClick={() => setMode(m)}
                  >
                    {m === 'radius' ? 'Lingkaran (radius)' : 'Poligon'}
                  </button>
                ))}
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === 'test'}
                  className={`rounded-md border px-3 py-1.5 text-sm ${mode === 'test' ? 'bg-primary text-primary-foreground' : 'hover:bg-accent'}`}
                  onClick={() => setMode('test')}
                >
                  Uji titik
                </button>
              </div>
            ) : null}

            <div className="h-96">
              <LocationMap
                center={center}
                radiusM={radius}
                polygon={mode === 'radius' && draft ? [] : polygon}
                mode={mode}
                testPoint={
                  testPoint && testResult ? { ...testPoint, inside: testResult.inside } : null
                }
                others={locations
                  .filter((l) => l.id !== shown?.id)
                  .map(({ id, name, latitude, longitude, radiusM }) => ({
                    id,
                    name,
                    latitude,
                    longitude,
                    radiusM,
                  }))}
                focusKey={focusKey}
                onMapClick={onMapClick}
              />
            </div>

            {testResult ? (
              <p role="status" className="text-sm">
                Titik uji{' '}
                <strong className={testResult.inside ? 'text-emerald-600' : 'text-destructive'}>
                  {testResult.inside ? 'di dalam area' : `${testResult.outsideByM} m di luar area`}
                </strong>{' '}
                · {testResult.distanceM} m dari titik pusat.
              </p>
            ) : null}

            {!draft && selected ? (
              <div className="space-y-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => readMyPosition('check')}
                >
                  Uji lokasi saya (GPS)
                </Button>
                {gps ? (
                  <FormMessage type={gps.accepted ? 'success' : 'error'}>
                    {gps.message}
                    {gps.accuracyM !== null ? ` Akurasi GPS ± ${Math.round(gps.accuracyM)} m.` : ''}
                  </FormMessage>
                ) : null}
              </div>
            ) : null}

            {draft ? (
              <form
                className="space-y-4"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  save();
                }}
              >
                {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}
                <FormField
                  name="name"
                  label="Nama lokasi"
                  required
                  value={draft.name}
                  onChange={(e) => update({ name: e.target.value })}
                  errors={errors?.name}
                />
                <TextareaField
                  name="address"
                  label="Alamat"
                  value={draft.address}
                  onChange={(e) => update({ address: e.target.value })}
                  errors={errors?.address}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    name="latitude"
                    label="Lintang (latitude)"
                    inputMode="decimal"
                    value={draft.latitude}
                    onChange={(e) => update({ latitude: e.target.value })}
                    onBlur={() => refocus('manual')}
                    errors={errors?.latitude}
                  />
                  <FormField
                    name="longitude"
                    label="Bujur (longitude)"
                    inputMode="decimal"
                    value={draft.longitude}
                    onChange={(e) => update({ longitude: e.target.value })}
                    onBlur={() => refocus('manual')}
                    errors={errors?.longitude}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => readMyPosition('center')}
                >
                  Pakai lokasi saya sebagai titik pusat
                </Button>

                {mode === 'polygon' ? (
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm">
                      Poligon: <strong>{draft.polygon.length}</strong> titik
                      {draft.polygon.length > 0 && draft.polygon.length < 3
                        ? ' — tambah minimal 3 titik'
                        : ''}
                      . Saat poligon dipakai, radius diabaikan.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!draft.polygon.length}
                        onClick={() => update({ polygon: draft.polygon.slice(0, -1) })}
                      >
                        Hapus titik terakhir
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!draft.polygon.length}
                        onClick={() => update({ polygon: [] })}
                      >
                        Kosongkan
                      </Button>
                    </div>
                    {errors?.polygon ? (
                      <p className="text-destructive text-xs">{errors.polygon[0]}</p>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <FormField
                    name="radiusM"
                    type="number"
                    label="Radius geofence (meter)"
                    min={GEOFENCE_RADIUS_MIN}
                    max={GEOFENCE_RADIUS_MAX}
                    value={draft.radiusM}
                    onChange={(e) => update({ radiusM: e.target.value })}
                    errors={errors?.radiusM}
                    hint={`${GEOFENCE_RADIUS_MIN}–${GEOFENCE_RADIUS_MAX} m. Pertimbangkan akurasi GPS ponsel (±10–50 m).`}
                  />
                  <input
                    type="range"
                    aria-label="Geser radius"
                    min={GEOFENCE_RADIUS_MIN}
                    max={1000}
                    step={10}
                    value={Math.min(1000, radius)}
                    onChange={(e) => update({ radiusM: e.target.value })}
                    className="w-full"
                  />
                </div>
                <SelectField
                  name="timezone"
                  label="Zona waktu"
                  placeholder={`Ikut perusahaan (${companyTimezone})`}
                  value={draft.timezone}
                  onChange={(e) => update({ timezone: e.target.value })}
                  options={TIMEZONES}
                  errors={errors?.timezone}
                />
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.isActive}
                    onChange={(e) => update({ isActive: e.target.checked })}
                  />
                  Lokasi aktif (dapat dipilih untuk karyawan & absensi)
                </label>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                    Batal
                  </Button>
                  <Button type="submit" disabled={pending}>
                    {pending ? 'Menyimpan…' : 'Simpan lokasi'}
                  </Button>
                </div>
              </form>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
