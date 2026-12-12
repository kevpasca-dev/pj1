import { AUDIT_REDACTED, AUDIT_REDACTED_KEYS } from '@hris/shared';

const MAX_DEPTH = 6;
const MAX_ARRAY = 50;
const MAX_STRING = 500;
/** Batas ukuran JSON yang disimpan per kolom audit (byte, kira-kira). */
export const AUDIT_JSON_MAX = 8_000;

const SENSITIVE = new Set<string>(AUDIT_REDACTED_KEYS.map((k) => k.toLowerCase()));

/** "attendancePinHash" / "attendance_pin_hash" → ["attendance", "pin", "hash"]. */
const words = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());

/**
 * Kunci sensitif bila salah satu katanya (bentuk tunggal) termasuk daftar, mis. `newPassword`,
 * `refreshTokens`, `confirmPin`. "mapping"/"author" tidak ikut tersamarkan.
 */
export function isSensitiveKey(key: string): boolean {
  return words(key).some((w) => SENSITIVE.has(w) || SENSITIVE.has(w.replace(/s$/, '')));
}

/**
 * Salinan nilai yang aman untuk audit log: kunci sensitif disamarkan, Buffer/biner dibuang,
 * string panjang dipotong, kedalaman & panjang array dibatasi.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string')
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array || ArrayBuffer.isView(value))
    return '[biner]';
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY).map((v) => redact(v, depth + 1));
    return value.length > MAX_ARRAY ? [...items, `… ${value.length - MAX_ARRAY} lainnya`] : items;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? AUDIT_REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return null;
}

/** Redaksi + batas ukuran; JSON terlalu besar diganti ringkasan kunci. */
export function auditJson(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const safe = redact(value);
  const text = JSON.stringify(safe);
  if (text.length <= AUDIT_JSON_MAX) return safe;
  return {
    _truncated: true,
    _size: text.length,
    keys: typeof safe === 'object' && safe ? Object.keys(safe as object).slice(0, 50) : [],
  };
}
