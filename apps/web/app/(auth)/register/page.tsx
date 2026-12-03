'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { Github } from '@/components/ui/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { passwordRule } from '@/lib/validation';

const schema = z.object({ name: z.string().trim().min(1, 'Name is required').max(120), email: z.string().email('Enter a valid email'), password: passwordRule });

export default function RegisterPage() {
  const router = useRouter();
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api('/auth/register', { method: 'POST', body: values });
      router.replace('/repositories?welcome=1');
    } catch (e) {
      form.setError('root', { message: errorMessage(e) });
    }
  });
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
          <Input id="password" type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Create account</Button>
      </form>
      <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
      <Button variant="secondary" className="w-full" asChild><a href="/api/v1/auth/github?mode=login"><Github />Sign up with GitHub</a></Button>
      <p className="mt-6 text-center text-sm text-muted">Already have an account? <Link href="/login" className="text-primary hover:underline">Log in</Link></p>
    </>
  );
}
