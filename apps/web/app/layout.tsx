import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { Providers } from '@/components/providers';
import './globals.css';

const sans = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'CodeMind AI', template: '%s · CodeMind AI' },
  description: 'Autonomous codebase intelligence: grounded answers, bug and security analysis, impact analysis and safe fixes.',
};

export const viewport: Viewport = { themeColor: '#080B12', width: 'device-width', initialScale: 1 };

// Applies the saved theme before paint to avoid a flash.
const themeScript = `try{var s=JSON.parse(localStorage.getItem('codemind-ui')||'{}');var t=(s.state&&s.state.theme)||'dark';document.documentElement.classList.toggle('dark',t==='dark')}catch(e){document.documentElement.classList.add('dark')}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} dark`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
