'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, MailCheck } from 'lucide-react';
import { Github } from '@/components/ui/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ApiError, api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input, PasswordInput } from '@/components/ui/form';
import { OtpInput } from '@/components/ui/otp-input';
import { passwordRule } from '@/lib/validation';

const schema = z.object({ name: z.string().trim().min(1, 'Name is required').max(120), email: z.string().email('Enter a valid email'), password: passwordRule });
type Values = z.infer<typeof schema>;
interface Pending { email: string; codeLength: number; expiresInSeconds: number; resendInSeconds: number }

const retryAfter = (e: unknown) => (e instanceof ApiError ? (e.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds : undefined);

export default function RegisterPage() {
  const [pending, setPending] = useState<Pending | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      setPending(await api<Pending>('/auth/register', { method: 'POST', body: values }));
    } catch (e) {
      // A code was already sent moments ago: go to the code step instead of failing.
      const wait = retryAfter(e);
      if (wait !== undefined) setPending({ email: values.email.trim().toLowerCase(), codeLength: 6, expiresInSeconds: 600, resendInSeconds: wait });
      else form.setError('root', { message: errorMessage(e) });
    }
  });

  if (pending) return <VerifyStep pending={pending} onBack={() => setPending(null)} />;

  const e = form.formState.errors;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
      <p className="mt-1.5 text-sm text-muted">Start analysing your repositories in minutes.</p>
      {e.root && <div role="alert" className="mt-5 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{e.root.message}</div>}
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="Full name" htmlFor="name" error={e.name?.message}><Input id="name" autoComplete="name" {...form.register('name')} /></Field>
        <Field label="Work email" htmlFor="email" error={e.email?.message}><Input id="email" type="email" autoComplete="email" {...form.register('email')} /></Field>
        <Field label="Password" htmlFor="password" error={e.password?.message} hint="10+ characters with upper, lower case and a number">
          <PasswordInput id="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Create account</Button>
      </form>
      <p className="mt-3 text-center text-xs text-muted">We&apos;ll email you a 6-digit code to confirm your address.</p>
      <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
      <Button variant="secondary" className="w-full" asChild><a href="/api/v1/auth/github?mode=login"><Github />Sign up with GitHub</a></Button>
      <p className="mt-6 text-center text-sm text-muted">Already have an account? <Link href="/login" className="text-primary hover:underline">Log in</Link></p>
    </>
  );
}

function VerifyStep({ pending, onBack }: { pending: Pending; onBack: () => void }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(pending.resendInSeconds);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const verify = async (value = code) => {
    if (value.length !== pending.codeLength || verifying) return;
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      await api('/auth/register/verify', { method: 'POST', body: { email: pending.email, code: value } });
      router.replace('/repositories?welcome=1');
    } catch (e) {
      setError(errorMessage(e));
      setCode('');
      setVerifying(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const next = await api<Pending>('/auth/register/resend', { method: 'POST', body: { email: pending.email } });
      setCooldown(next.resendInSeconds);
      setCode('');
      setNotice(`A new code was sent to ${pending.email}.`);
    } catch (e) {
      const wait = retryAfter(e);
      if (wait !== undefined) setCooldown(wait);
      setError(errorMessage(e));
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      <button type="button" onClick={onBack} className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-fg">
        <ArrowLeft className="size-4" />Back
      </button>
      <span className="flex size-12 items-center justify-center rounded-xl bg-gradient-to-br from-primary/15 via-secondary/15 to-accent/15 ring-1 ring-primary/20">
        <MailCheck className="size-6 text-primary" />
      </span>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight">Check your email</h1>
      <p className="mt-1.5 text-sm text-muted">
        We sent a {pending.codeLength}-digit code to <span className="font-medium text-fg">{pending.email}</span>. Enter it below to create your account.
      </p>

      {error && <div role="alert" className="mt-5 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
      {notice && !error && <div role="status" className="mt-5 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">{notice}</div>}

      <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="mt-6 space-y-5" noValidate>
        <OtpInput length={pending.codeLength} value={code} onChange={(v) => { setCode(v); if (error) setError(null); }} onComplete={(v) => void verify(v)} disabled={verifying} invalid={!!error} autoFocus />
        <Button type="submit" className="w-full" loading={verifying} disabled={code.length !== pending.codeLength}>Verify &amp; create account</Button>
      </form>

      <div className="mt-6 text-center text-sm text-muted">
        Didn&apos;t get the code?{' '}
        {cooldown > 0
          ? <span className="tabular-nums">Resend in {cooldown}s</span>
          : <button type="button" onClick={resend} disabled={resending} className="font-medium text-primary hover:underline disabled:opacity-50">{resending ? 'Sending…' : 'Resend code'}</button>}
      </div>
      <p className="mt-3 text-center text-xs text-muted">
        The code expires in {Math.round(pending.expiresInSeconds / 60)} minutes. Wrong email?{' '}
        <button type="button" onClick={onBack} className="text-primary hover:underline">Change it</button>
      </p>
    </>
  );
}
