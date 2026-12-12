import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@hris/ui';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Masuk' };

export default function LoginPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Masuk</CardTitle>
        <CardDescription>Gunakan email kantor atau NIK Anda.</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={<div className="h-64" aria-busy="true" />}>
          <LoginForm />
        </Suspense>
      </CardContent>
    </Card>
  );
}
