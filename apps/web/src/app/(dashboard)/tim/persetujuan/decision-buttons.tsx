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
  DialogTrigger,
} from '@hris/ui';
import { useState, useTransition } from 'react';
import { Textarea } from '@/components/fields';
import { FormMessage } from '@/components/form-field';
import { decideApprovalAction, type RequestActionState } from '../../pengajuan/actions';

/** Setujui / tolak satu langkah persetujuan. */
export function DecisionButtons({ id, title }: { id: string; title: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<RequestActionState<{ outcome: string }> | null>(null);
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null);
  const [note, setNote] = useState('');

  return (
    <div className="flex shrink-0 flex-col gap-2 sm:w-36">
      {result?.ok && !mode ? (
        <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">
          {result.message}
        </p>
      ) : null}
      <Dialog
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open) setMode(null);
        }}
      >
        <DialogTrigger asChild>
          <Button
            size="sm"
            disabled={pending}
            onClick={() => {
              setResult(null);
              setNote('');
              setMode('approve');
            }}
          >
            Setujui
          </Button>
        </DialogTrigger>
        <DialogTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setResult(null);
              setNote('');
              setMode('reject');
            }}
          >
            Tolak
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {mode === 'reject' ? 'Tolak' : 'Setujui'} {title}?
            </DialogTitle>
            <DialogDescription>
              {mode === 'reject'
                ? 'Alasan penolakan wajib diisi dan ditampilkan ke pemohon.'
                : 'Catatan opsional. Bila masih ada langkah berikutnya, pengajuan diteruskan.'}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label={mode === 'reject' ? 'Alasan penolakan' : 'Catatan'}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          {result?.error ? <FormMessage type="error">{result.error}</FormMessage> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Batal</Button>
            </DialogClose>
            <Button
              variant={mode === 'reject' ? 'destructive' : 'default'}
              disabled={pending || (mode === 'reject' && note.trim().length < 3)}
              onClick={() =>
                startTransition(async () => {
                  const response = await decideApprovalAction(id, mode ?? 'approve', note);
                  setResult(response);
                  if (response.ok) setMode(null);
                })
              }
            >
              {pending ? 'Memproses…' : mode === 'reject' ? 'Tolak' : 'Setujui'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
