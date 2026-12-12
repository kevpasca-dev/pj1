import { REQUEST_STATUS_LABEL } from '@hris/shared';
import { Badge } from '@/components/fields';
import { formatDateTime } from '@/lib/hris/format';
import { REQUEST_STATUS_TONE } from '@/lib/hris/requests-ui';
import type { ApprovalStepItem } from '@/lib/hris/types';

const APPROVER_LABEL: Record<ApprovalStepItem['approverType'], string> = {
  DIRECT_MANAGER: 'Atasan langsung',
  DEPARTMENT_HEAD: 'Kepala departemen',
  ROLE: 'Peran',
};

/** Riwayat persetujuan bertingkat sebuah pengajuan. */
export function ApprovalTimeline({ steps }: { steps: ApprovalStepItem[] }) {
  if (!steps.length) return null;
  return (
    <ol className="space-y-2 border-l pl-4 text-sm" aria-label="Riwayat persetujuan">
      {steps.map((step) => (
        <li key={step.id} className="relative">
          <span
            aria-hidden="true"
            className={`absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 ${
              step.status === 'APPROVED'
                ? 'border-emerald-500 bg-emerald-500'
                : step.status === 'REJECTED'
                  ? 'border-destructive bg-destructive'
                  : step.status === 'PENDING'
                    ? 'border-amber-500 bg-background'
                    : 'border-muted-foreground bg-background'
            }`}
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {step.stepOrder}. {step.approverName ?? APPROVER_LABEL[step.approverType]}
            </span>
            <span className="text-muted-foreground text-xs">
              {APPROVER_LABEL[step.approverType]}
            </span>
            <Badge tone={REQUEST_STATUS_TONE[step.status]}>
              {REQUEST_STATUS_LABEL[step.status]}
            </Badge>
          </div>
          {step.actedAt ? (
            <p className="text-muted-foreground text-xs">
              {step.actedByName ?? '—'}
              {step.onBehalfOfName ? ` (atas nama ${step.onBehalfOfName})` : ''} ·{' '}
              {formatDateTime(step.actedAt)}
            </p>
          ) : null}
          {step.note ? <p className="text-xs">“{step.note}”</p> : null}
        </li>
      ))}
    </ol>
  );
}
