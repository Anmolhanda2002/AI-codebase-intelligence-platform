'use client';
import { ShieldAlert } from 'lucide-react';
import { FindingsView } from '@/features/findings/findings-view';

export default function SecurityPage() {
  return (
    <FindingsView kind="security" icon={ShieldAlert} title="Security Scanner"
      description="OWASP-related risks (injection, broken access control, secrets, weak crypto, SSRF, path traversal, unsafe uploads) plus dependency advisories from OSV.dev, Bandit and Semgrep when installed. Repository code is never executed during analysis." />
  );
}
