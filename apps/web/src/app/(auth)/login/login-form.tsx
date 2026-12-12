'use client';

import { Button } from '@hris/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { FormField, FormMessage } from '@/components/form-field';
import { describeDevice, getDeviceFingerprint } from '@/lib/device';
import { loginAction } from '../actions';

export function LoginForm() {
  const searchParams = useSearchParams();
  const [state, formAction, pending] = useActionState(loginAction, null);
  const [device, setDevice] = useState<{ fingerprint: string; name: string } | null>(null);

  useEffect(() => {
    let active = true;
    void getDeviceFingerprint().then((fingerprint) => {
      if (active && fingerprint)
        setDevice({ fingerprint, name: describeDevice(navigator.userAgent) });
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {searchParams.get('reset') === '1' && !state ? (
        <FormMessage type="success">
          Password berhasil diubah. Silakan login dengan password baru.
        </FormMessage>
      ) : null}
      {state?.error ? <FormMessage type="error">{state.error}</FormMessage> : null}

      <input type="hidden" name="next" value={searchParams.get('next') ?? ''} />
      <input type="hidden" name="deviceFingerprint" value={device?.fingerprint ?? ''} />
      <input type="hidden" name="deviceName" value={device?.name ?? ''} />

      <FormField
        name="identifier"
        label="Email atau NIK"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
        autoFocus
        // key: isi ulang nilai sebelumnya setelah form di-reset oleh React.
        key={`identifier-${state?.values?.identifier ?? ''}`}
        defaultValue={state?.values?.identifier}
        errors={state?.fieldErrors?.identifier}
      />
      <div className="space-y-1.5">
        <FormField
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          errors={state?.fieldErrors?.password}
        />
        <div className="text-right">
          <Link href="/forgot-password" className="text-primary text-xs hover:underline">
            Lupa password?
          </Link>
        </div>
      </div>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Memproses…' : 'Masuk'}
      </Button>
    </form>
  );
}
