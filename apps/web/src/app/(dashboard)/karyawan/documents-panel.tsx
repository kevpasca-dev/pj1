'use client';

import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABEL,
  type DocumentType,
} from '@hris/shared';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import { useRef, useState, useTransition } from 'react';
import { NativeSelect } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { formatBytes, formatDateTime } from '@/lib/hris/format';
import type { EmployeeDocument } from '@/lib/hris/types';
import {
  confirmDocumentUploadAction,
  deleteDocumentAction,
  requestDocumentUploadAction,
} from './actions';

/**
 * Daftar & unggah dokumen karyawan (T-03.05). File dikirim langsung dari browser ke
 * object storage lewat presigned URL, lalu dikonfirmasi ke API.
 */
export function DocumentsPanel({
  employeeId,
  documents,
  canManage,
}: {
  employeeId: string;
  documents: EmployeeDocument[];
  canManage: boolean;
}) {
  const [type, setType] = useState<DocumentType>('KTP');
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, startDelete] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload() {
    const file = fileRef.current?.files?.[0];
    setMessage(null);
    if (!file) return setMessage({ type: 'error', text: 'Pilih file terlebih dahulu.' });
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
      return setMessage({ type: 'error', text: 'Tipe file harus PDF, JPG, PNG, atau WEBP.' });
    }
    if (file.size > DOCUMENT_MAX_BYTES) {
      return setMessage({ type: 'error', text: 'Ukuran file maksimal 5 MB.' });
    }

    setBusy(true);
    try {
      const ticket = await requestDocumentUploadAction(employeeId, {
        type,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!ticket.ok) return setMessage({ type: 'error', text: ticket.error });

      const put = await fetch(ticket.ticket.uploadUrl, {
        method: 'PUT',
        headers: ticket.ticket.headers,
        body: file,
      }).catch(() => null);
      if (!put?.ok) {
        return setMessage({
          type: 'error',
          text: 'Gagal mengirim file ke penyimpanan. Periksa koneksi lalu coba lagi.',
        });
      }

      const confirmed = await confirmDocumentUploadAction(employeeId, ticket.ticket.uploadId);
      if (!confirmed.ok) return setMessage({ type: 'error', text: confirmed.error });
      setMessage({ type: 'success', text: `${file.name} berhasil diunggah.` });
      if (fileRef.current) fileRef.current.value = '';
    } finally {
      setBusy(false);
    }
  }

  function remove(document: EmployeeDocument) {
    if (
      !window.confirm(`Hapus dokumen "${document.fileName}"? Tindakan ini tidak dapat dibatalkan.`)
    )
      return;
    startDelete(async () => {
      const result = await deleteDocumentAction(employeeId, document.id);
      setMessage(
        result.error
          ? { type: 'error', text: result.error }
          : { type: 'success', text: result.success! },
      );
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dokumen</CardTitle>
        <CardDescription>PDF, JPG, PNG, atau WEBP, maksimal 5 MB per file.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {message ? <FormMessage type={message.type}>{message.text}</FormMessage> : null}

        {canManage ? (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
            <div className="space-y-1">
              <label htmlFor="doc-type" className="text-xs font-medium">
                Jenis
              </label>
              <NativeSelect
                id="doc-type"
                value={type}
                onChange={(e) => setType(e.target.value as DocumentType)}
                className="w-44"
              >
                {DOCUMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {DOCUMENT_TYPE_LABEL[t]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="min-w-56 flex-1 space-y-1">
              <label htmlFor="doc-file" className="text-xs font-medium">
                File
              </label>
              <input
                id="doc-file"
                ref={fileRef}
                type="file"
                accept={DOCUMENT_MIME_TYPES.join(',')}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-transparent file:px-3 file:py-1.5"
              />
            </div>
            <Button type="button" onClick={upload} disabled={busy}>
              {busy ? 'Mengunggah…' : 'Unggah'}
            </Button>
          </div>
        ) : null}

        {documents.length === 0 ? (
          <p className="text-muted-foreground text-sm">Belum ada dokumen.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {documents.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{d.fileName}</p>
                  <p className="text-muted-foreground text-xs">
                    {DOCUMENT_TYPE_LABEL[d.type as DocumentType] ?? d.type} ·{' '}
                    {formatBytes(d.sizeBytes)} · {formatDateTime(d.createdAt)}
                  </p>
                </div>
                <div className="flex gap-1">
                  <a
                    href={`/unduh/dokumen/${employeeId}/${d.id}`}
                    className="hover:bg-accent rounded-md px-3 py-1.5 text-sm font-medium"
                  >
                    Unduh
                  </a>
                  {canManage ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      disabled={deleting}
                      onClick={() => remove(d)}
                    >
                      Hapus
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
