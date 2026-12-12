import { Label, cn } from '@hris/ui';
import type { ComponentProps, ReactNode } from 'react';

const controlClass =
  'border-input bg-background ring-offset-background focus-visible:ring-ring aria-invalid:border-destructive flex w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50';

export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(controlClass, 'h-10', className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(controlClass, 'min-h-20', className)} {...props} />;
}

interface FieldShellProps {
  id: string;
  label: string;
  errors?: string[];
  hint?: string;
  children: (describedBy: string | undefined, invalid: boolean) => ReactNode;
}

/** Label + kontrol + pesan error/hint yang terhubung lewat aria-describedby. */
export function FieldShell({ id, label, errors, hint, children }: FieldShellProps) {
  const invalid = !!errors?.length;
  const describedBy = invalid ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(describedBy, invalid)}
      {invalid ? (
        <p id={`${id}-error`} className="text-destructive text-xs">
          {errors![0]}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function SelectField({
  name,
  label,
  errors,
  hint,
  options,
  placeholder,
  ...props
}: ComponentProps<'select'> & {
  name: string;
  label: string;
  errors?: string[];
  hint?: string;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  const id = props.id ?? name;
  return (
    <FieldShell id={id} label={label} errors={errors} hint={hint}>
      {(describedBy, invalid) => (
        <NativeSelect
          id={id}
          name={name}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          {...props}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      )}
    </FieldShell>
  );
}

export function TextareaField({
  name,
  label,
  errors,
  hint,
  ...props
}: ComponentProps<'textarea'> & { name: string; label: string; errors?: string[]; hint?: string }) {
  const id = props.id ?? name;
  return (
    <FieldShell id={id} label={label} errors={errors} hint={hint}>
      {(describedBy, invalid) => (
        <Textarea
          id={id}
          name={name}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          {...props}
        />
      )}
    </FieldShell>
  );
}

const badgeTones = {
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  danger: 'bg-destructive/15 text-destructive',
  info: 'bg-primary/10 text-primary',
} as const;

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: ComponentProps<'span'> & { tone?: keyof typeof badgeTones }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {description ? <p className="text-muted-foreground text-sm">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function AccessDenied() {
  return (
    <div className="mx-auto max-w-xl rounded-xl border p-6">
      <h1 className="text-lg font-semibold">Akses ditolak</h1>
      <p className="text-muted-foreground text-sm">
        Anda tidak memiliki hak akses untuk membuka halaman ini.
      </p>
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="bg-muted h-8 w-60 animate-pulse rounded-md" />
      <div className="bg-muted h-64 animate-pulse rounded-xl" />
    </div>
  );
}
