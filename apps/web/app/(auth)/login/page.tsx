'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { Github } from '@/components/ui/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input, PasswordInput } from '@/components/ui/form';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
const OAUTH_ERRORS: Record<string, string> = {
  github_denied: 'GitHub authorization was cancelled.', github_state: 'The GitHub sign-in link expired. Please try again.',
  github_no_email: 'Your GitHub account has no verified email address.', github_email_conflict: 'An account with this email exists. Log in with your password, then connect GitHub in Settings.',
  github_already_linked: 'That GitHub account is linked to another user.',
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const oauthError = params.get('error');

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api('/auth/login', { method: 'POST', body: values });
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    } catch (e) {
      form.setError('root', { message: errorMessage(e) });
    }
  });

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
      <p className="mt-1.5 text-sm text-muted">Log in to your CodeMind workspace.</p>
      {(oauthError || form.formState.errors.root) && (
        <div role="alert" className="mt-5 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {form.formState.errors.root?.message ?? OAUTH_ERRORS[oauthError!] ?? 'Sign-in failed.'}
        </div>
      )}
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={form.formState.errors.password?.message}>
          <PasswordInput id="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <div className="flex justify-end"><Link href="/forgot-password" className="text-xs text-primary hover:underline">Forgot password?</Link></div>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Log in</Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
      <Button variant="secondary" className="w-full" asChild>
        <a href="/api/v1/auth/github?mode=login"><Github />Continue with GitHub</a>
      </Button>
      <p className="mt-6 text-center text-sm text-muted">No account? <Link href="/register" className="text-primary hover:underline">Create one</Link></p>
    </>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
