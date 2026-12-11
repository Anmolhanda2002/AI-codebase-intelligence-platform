import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Markdown, DiffView } from '@/components/ui/code';
import { EvidenceBadge, SeverityBadge } from '@/components/ui/domain';
import { EmptyState, ErrorState, Pagination } from '@/components/ui/primitives';
import LoginPage from '@/app/(auth)/login/page';
import RegisterPage from '@/app/(auth)/register/page';

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe('design system', () => {
  it('renders severity and evidence badges with distinct labels', () => {
    render(<><SeverityBadge severity="critical" /><EvidenceBadge type="ai_inferred" /><EvidenceBadge type="static_analysis" /></>);
    expect(screen.getByText('critical')).toBeInTheDocument();
    expect(screen.getByText('AI-inferred')).toBeInTheDocument();
    expect(screen.getByText('Static analysis')).toBeInTheDocument();
  });

  it('turns [S#] citations into buttons that report the citation id', async () => {
    const onCitation = vi.fn();
    render(<Markdown onCitation={onCitation}>{'Tokens are verified in requireAuth [S2].'}</Markdown>);
    await userEvent.click(screen.getByRole('button', { name: 'S2' }));
    expect(onCitation).toHaveBeenCalledWith('S2');
  });

  it('colours unified diffs by line type', () => {
    const { container } = render(<DiffView diff={'--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-old\n+new'} />);
    const lines = container.querySelectorAll('div > div');
    expect([...lines].find((l) => l.textContent === '+new')?.className).toMatch(/success/);
    expect([...lines].find((l) => l.textContent === '-old')?.className).toMatch(/danger/);
  });

  it('paginates', () => {
    const onPage = vi.fn();
    render(<Pagination page={2} totalPages={3} total={55} onPage={onPage} />);
    fireEvent.click(screen.getByLabelText('Next page'));
    fireEvent.click(screen.getByLabelText('Previous page'));
    expect(onPage.mock.calls).toEqual([[3], [1]]);
    expect(screen.getByText(/Page 2 of 3/)).toBeInTheDocument();
  });

  it('shows empty and error states with retry', () => {
    const retry = vi.fn();
    render(<><EmptyState title="Nothing here" description="Run a scan" /><ErrorState error={new Error('Boom')} onRetry={retry} /></>);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});

describe('auth forms', () => {
  it('validates login fields before submitting', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    wrap(<LoginPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows server errors from the API on login', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }), { status: 401 }));
    wrap(<LoginPage />);
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText('Password'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });

  it('enforces the password policy on registration', async () => {
    wrap(<RegisterPage />);
    await userEvent.type(screen.getByLabelText('Full name'), 'Ada');
    await userEvent.type(screen.getByLabelText('Work email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'alllowercase1');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByText('Include an uppercase letter')).toBeInTheDocument());
  });

  it('shows and hides the password with the eye button', async () => {
    wrap(<RegisterPage />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('asks for the emailed code after sign-up and verifies it before the account exists', async () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify({ success: true, data: body }), { status });
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ pending: true, email: 'ada@example.com', codeLength: 6, expiresInSeconds: 600, resendInSeconds: 60 }, 202))
      .mockResolvedValueOnce(json({ user: { _id: 'u1', name: 'Ada', email: 'ada@example.com', emailVerified: true } }, 201));
    wrap(<RegisterPage />);
    await userEvent.type(screen.getByLabelText('Full name'), 'Ada');
    await userEvent.type(screen.getByLabelText('Work email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'Str0ngPassw0rd');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    expect(screen.getByText(/Resend in 60s/)).toBeInTheDocument();

    const first = screen.getByLabelText('Digit 1 of 6');
    first.focus();
    await userEvent.paste('482913');
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const [url, init] = fetchSpy.mock.calls[1];
    expect(url).toBe('/api/v1/auth/register/verify');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ email: 'ada@example.com', code: '482913' });
  });
});
