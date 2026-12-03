'use client';
import { CheckCircle2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Spinner } from '@/components/ui/primitives';

function Verify() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<{ status: 'loading' | 'ok' | 'error'; message?: string }>({ status: 'loading' });
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) return setState({ status: 'error', message: 'Missing verification token.' });
    api('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setState({ status: 'ok' }))
      .catch((e) => setState({ status: 'error', message: errorMessage(e) }));
  }, [token]);
  if (state.status === 'loading') return <Spinner label="Verifying your email…" />;
  return (
    <div className="text-center">
      {state.status === 'ok' ? <CheckCircle2 className="mx-auto size-10 text-success" /> : <XCircle className="mx-auto size-10 text-danger" />}
      <h1 className="mt-4 text-xl font-semibold">{state.status === 'ok' ? 'Email verified' : 'Verification failed'}</h1>
      <p className="mt-2 text-sm text-muted">{state.status === 'ok' ? 'Your email address is confirmed.' : state.message}</p>
      <Link href="/dashboard" className="mt-6 inline-block text-sm text-primary hover:underline">Continue to CodeMind</Link>
    </div>
  );
}

export default function VerifyEmailPage() {
  return <Suspense><Verify /></Suspense>;
}
