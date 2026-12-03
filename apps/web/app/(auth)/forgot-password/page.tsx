'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';

const schema = z.object({ email: z.string().email('Enter a valid email') });

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await api('/auth/forgot-password', { method: 'POST', body: v });
      setSent(true);
    } catch (e) {
      form.setError('root', { message: errorMessage(e) });
    }
  });
  if (sent) {
    return (
      <div className="text-center">
        <MailCheck className="mx-auto size-10 text-success" />
        <h1 className="mt-4 text-xl font-semibold">Check your email</h1>
        <p className="mt-2 text-sm text-muted">If an account exists for that address, we sent a link to reset your password. It expires in one hour.</p>
        <Link href="/login" className="mt-6 inline-block text-sm text-primary hover:underline">Back to log in</Link>
      </div>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1.5 text-sm text-muted">Enter your email and we will send you a reset link.</p>
      {form.formState.errors.root && <div role="alert" className="mt-5 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{form.formState.errors.root.message}</div>}
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}><Input id="email" type="email" {...form.register('email')} /></Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Send reset link</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted"><Link href="/login" className="text-primary hover:underline">Back to log in</Link></p>
    </>
  );
}
