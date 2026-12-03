'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { Toaster } from 'sonner';
import { ApiError } from '@/lib/api';
import { useAppStore } from '@/lib/store';

function ThemeSync() {
  const theme = useAppStore((s) => s.theme);
  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
          },
        },
      }),
  );
  const theme = useAppStore((s) => s.theme);
  return (
    <QueryClientProvider client={client}>
      <ThemeSync />
      {children}
      <Toaster theme={theme} position="bottom-right" richColors closeButton toastOptions={{ className: 'border' }} />
    </QueryClientProvider>
  );
}
