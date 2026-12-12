const STORAGE_KEY = 'hris_device_id';

/** Nama perangkat yang mudah dibaca dari user agent, mis. "Chrome di Android". */
export function describeDevice(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(userAgent)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(userAgent)
      ? 'iOS'
      : /Windows/.test(userAgent)
        ? 'Windows'
        : /Mac OS X/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : 'perangkat tidak dikenal';
  return `${browser} di ${os}`;
}

/**
 * Sidik jari perangkat untuk device binding: ID acak per browser yang disimpan di
 * localStorage, lalu di-hash SHA-256. Tidak memakai data identitas perangkat apa pun.
 */
export async function getDeviceFingerprint(): Promise<string | null> {
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(STORAGE_KEY, id);
    }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // localStorage/crypto.subtle tidak tersedia (mis. mode privat ketat atau bukan HTTPS).
    return null;
  }
}
