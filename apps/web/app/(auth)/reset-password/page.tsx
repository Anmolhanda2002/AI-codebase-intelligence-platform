'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { passwordRule } from '@/lib/validation';

const schema = z.object({ password: passwordRule, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password: v.password } });
      toast.success('Password updated. Please log in.');
      router.replace('/login');
    } catch (e) {
      form.setError('root', { message: errorMessage(e) });
    }
  });
  if (!token) return <p className="text-sm text-danger">This reset link is invalid. <Link className="text-primary underline" href="/forgot-password">Request a new one</Link>.</p>;
  const e = form.formState.errors;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-muted">All other sessions will be signed out.</p>
      {e.root && <div role="alert" className="mt-5 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{e.root.message}</div>}
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="New password" htmlFor="password" error={e.password?.message}><Input id="password" type="password" autoComplete="new-password" {...form.register('password')} /></Field>
        <Field label="Confirm password" htmlFor="confirm" error={e.confirm?.message}><Input id="confirm" type="password" autoComplete="new-password" {...form.register('confirm')} /></Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Update password</Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><ResetForm /></Suspense>;
}
