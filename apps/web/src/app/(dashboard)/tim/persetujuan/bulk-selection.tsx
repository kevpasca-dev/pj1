'use client';

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@hris/ui';
import { BULK_APPROVAL_MAX } from '@hris/shared';
import { createContext, type ReactNode, use, useState, useTransition } from 'react';
import { Textarea } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { type ActionState, bulkDecideAction } from '../../notifikasi/actions';
import type { BulkDecisionResult } from '@/lib/hris/types';

interface Selection {
  selected: Set<string>;
  toggle: (id: string, on: boolean) => void;
}

const SelectionContext = createContext<Selection | null>(null);

/** Pilih beberapa pengajuan lalu setujui/tolak sekaligus (T-08.06). */
export function BulkSelection({ ids, children }: { ids: string[]; children: ReactNode }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [mode, setMode] = useState<'APPROVED' | 'REJECTED' | null>(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<ActionState<BulkDecisionResult> | null>(null);
  const [pending, startTransition] = useTransition();
  // Abaikan pilihan yang sudah tidak ada di halaman (mis. setelah disetujui).
  const active = ids.filter((id) => selected.has(id));
  const allSelected =
    active.length > 0 && active.length === Math.min(ids.length, BULK_APPROVAL_MAX);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on && next.size < BULK_APPROVAL_MAX) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <SelectionContext value={{ selected, toggle }}>
      <div className="bg-muted/40 sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border p-2">
        <label className="flex items-center gap-2 px-1 text-sm">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(e) =>
              setSelected(e.target.checked ? new Set(ids.slice(0, BULK_APPROVAL_MAX)) : new Set())
            }
          />
          {active.length ? `${active.length} dipilih` : 'Pilih semua'}
        </label>
        <span className="flex-1" />
        <Button
          size="sm"
          disabled={!active.length || pending}
          onClick={() => {
            setNote('');
            setResult(null);
            setMode('APPROVED');
          }}
        >
          Setujui terpilih
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!active.length || pending}
          onClick={() => {
            setNote('');
            setResult(null);
            setMode('REJECTED');
          }}
        >
          Tolak terpilih
        </Button>
      </div>
      {result && !mode ? (
        <div className="space-y-1">
          {result.message ? (
            <FormMessage type={result.ok ? 'success' : 'error'}>{result.message}</FormMessage>
          ) : null}
          {result.data?.results
            .filter((r) => !r.ok)
            .map((r) => (
              <p key={r.id} className="text-destructive text-xs">
                {r.error?.message}
              </p>
            ))}
        </div>
      ) : null}
      {children}
      <Dialog open={mode !== null} onOpenChange={(open) => !open && setMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {mode === 'REJECTED' ? 'Tolak' : 'Setujui'} {active.length} pengajuan?
            </DialogTitle>
            <DialogDescription>
              {mode === 'REJECTED'
                ? 'Alasan yang sama dikirim ke setiap pemohon.'
                : 'Pengajuan dengan langkah berikutnya akan diteruskan ke penyetuju selanjutnya.'}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label={mode === 'REJECTED' ? 'Alasan penolakan' : 'Catatan'}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          {result?.error && mode ? <FormMessage type="error">{result.error}</FormMessage> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Batal</Button>
            </DialogClose>
            <Button
              variant={mode === 'REJECTED' ? 'destructive' : 'default'}
              disabled={pending || (mode === 'REJECTED' && note.trim().length < 3)}
              onClick={() =>
                startTransition(async () => {
                  const response = await bulkDecideAction(active, mode ?? 'APPROVED', note);
                  setResult(response);
                  if (response.data) {
                    setMode(null);
                    setSelected(new Set());
                  }
                })
              }
            >
              {pending ? 'Memproses…' : mode === 'REJECTED' ? 'Tolak' : 'Setujui'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SelectionContext>
  );
}

export function SelectCheckbox({ id, label }: { id: string; label: string }) {
  const selection = use(SelectionContext);
  if (!selection) return null;
  return (
    <input
      type="checkbox"
      className="mt-1 size-4 shrink-0"
      aria-label={`Pilih ${label}`}
      checked={selection.selected.has(id)}
      onChange={(e) => selection.toggle(id, e.target.checked)}
    />
  );
}
