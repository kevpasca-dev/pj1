import { apiFetch, apiFetchRaw, getSession } from '@/lib/auth/session';

const json = (status: number, message: string) =>
  Response.json({ success: false, error: { statusCode: status, message } }, { status });

/** Teruskan unduhan berkas dari API (header Content-Type & Content-Disposition dipertahankan). */
export async function proxyDownload(path: string): Promise<Response> {
  const session = await getSession();
  if (!session) return json(401, 'Silakan login terlebih dahulu');
  let response: Response;
  try {
    response = await apiFetchRaw(path, {}, session);
  } catch {
    return json(503, 'Server tidak dapat dihubungi');
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    return json(response.status, body?.error?.message ?? 'Berkas tidak dapat diunduh');
  }
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const name of ['content-type', 'content-disposition', 'content-length']) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(response.body, { status: 200, headers });
}

/** Arahkan ke presigned URL dokumen (berlaku singkat). */
export async function redirectToDocument(
  employeeId: string,
  documentId: string,
): Promise<Response> {
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(employeeId) || !uuid.test(documentId)) return json(400, 'Data tidak valid');
  const session = await getSession();
  if (!session) return json(401, 'Silakan login terlebih dahulu');
  const result = await apiFetch<{ url: string }>(
    `/employees/${employeeId}/documents/${documentId}/download`,
    {},
    session,
  );
  if (!result.ok) return json(result.status, result.error.message);
  return new Response(null, {
    status: 302,
    headers: { Location: result.data.url, 'Cache-Control': 'private, no-store' },
  });
}
