import { Input, Label } from '@hris/ui';
import type { ComponentProps } from 'react';

interface FormFieldProps extends ComponentProps<typeof Input> {
  name: string;
  label: string;
  errors?: string[];
  hint?: string;
}

/** Label + input + pesan error yang terhubung lewat aria-describedby. */
export function FormField({ name, label, errors, hint, id, ...props }: FormFieldProps) {
  const inputId = id ?? name;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const describedBy = [errors?.length ? errorId : null, hint ? hintId : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        name={name}
        aria-invalid={errors?.length ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...props}
      />
      {hint && !errors?.length ? (
        <p id={hintId} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
      {errors?.length ? (
        <p id={errorId} className="text-destructive text-xs">
          {errors[0]}
        </p>
      ) : null}
    </div>
  );
}

export function FormMessage({
  type,
  children,
}: {
  type: 'error' | 'success';
  children: React.ReactNode;
}) {
  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={
        type === 'error'
          ? 'border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm'
          : 'rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400'
      }
    >
      {children}
    </div>
  );
}
