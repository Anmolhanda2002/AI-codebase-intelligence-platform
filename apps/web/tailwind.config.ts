import type { Config } from 'tailwindcss';

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './features/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'),
        sidebar: v('sidebar'),
        card: v('card'),
        elevated: v('elevated'),
        border: v('border'),
        fg: v('fg'),
        muted: v('muted'),
        primary: { DEFAULT: v('primary'), fg: '#ffffff' },
        secondary: v('secondary'),
        accent: v('accent'),
        success: v('success'),
        warning: v('warning'),
        danger: v('danger'),
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular'],
      },
      borderRadius: { lg: '10px', md: '8px', sm: '6px' },
      boxShadow: {
        card: '0 1px 0 0 rgb(255 255 255 / 0.03) inset, 0 1px 2px rgb(0 0 0 / 0.25)',
        glow: '0 0 0 1px rgb(var(--primary) / 0.35), 0 8px 30px -10px rgb(var(--primary) / 0.45)',
      },
      keyframes: {
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        // Opacity only: a transform here would override positioning transforms (e.g. centered dialogs).
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: { 'fade-in': 'fade-in .25s ease-out both' },
    },
  },
  plugins: [],
} satisfies Config;
