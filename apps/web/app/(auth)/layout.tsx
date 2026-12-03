import { Sparkles } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh">
      <div className="relative hidden w-[46%] overflow-hidden border-r bg-sidebar lg:block">
        <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]" />
        <div className="absolute -left-32 -top-32 size-[420px] rounded-full bg-primary/20 blur-[120px]" />
        <div className="absolute bottom-0 right-0 size-[320px] rounded-full bg-accent/10 blur-[120px]" />
        <div className="relative flex h-full flex-col justify-between p-12">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-primary via-secondary to-accent"><Sparkles className="size-4 text-white" /></span>
            <span className="text-lg font-semibold">CodeMind <span className="text-gradient">AI</span></span>
          </div>
          <div className="max-w-md">
            <h2 className="text-3xl font-semibold leading-tight tracking-tight">A senior engineer that has read <span className="text-gradient">every line</span> of your codebase.</h2>
            <ul className="mt-8 space-y-3 text-sm text-muted">
              {['Answers grounded in your code, with file and line citations', 'Bug, security and performance analysis with evidence labels', 'Impact analysis before you change a model or API', 'Fixes proposed as reviewable diffs — never pushed without approval'].map((t) => (
                <li key={t} className="flex gap-2.5"><span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />{t}</li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-muted/70">Your code is analysed in isolation per organization. Tokens are encrypted at rest.</p>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm animate-fade-in">{children}</div>
      </div>
    </div>
  );
}
