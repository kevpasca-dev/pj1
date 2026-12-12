import { Card, CardContent } from '@hris/ui';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from './reset-password-form';

export const metadata: Metadata = { title: 'Atur password' };

export default function ResetPasswordPage() {
  return (
    <Card>
      <CardContent className="pt-6">
        <Suspense fallback={<div className="h-72" aria-busy="true" />}>
          <ResetPasswordForm />
        </Suspense>
      </CardContent>
    </Card>
  );
}
