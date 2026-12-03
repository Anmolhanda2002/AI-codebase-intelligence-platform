import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function timeAgo(date?: string | Date | null): string {
  if (!date) return '—';
  const s = Math.round((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(date).toLocaleDateString();
}

export const formatNumber = (n?: number | null) => (n === null || n === undefined ? '—' : new Intl.NumberFormat('en', { notation: n >= 10_000 ? 'compact' : 'standard' }).format(n));

export const LANGUAGE_FOR_MONACO: Record<string, string> = {
  typescript: 'typescript', tsx: 'typescript', javascript: 'javascript', python: 'python', go: 'go', java: 'java', rust: 'rust',
  json: 'json', yaml: 'yaml', markdown: 'markdown', sql: 'sql', css: 'css', scss: 'scss', html: 'html', ruby: 'ruby', php: 'php',
  csharp: 'csharp', kotlin: 'kotlin', bash: 'shell', dockerfile: 'dockerfile', graphql: 'graphql', prisma: 'plaintext',
};
