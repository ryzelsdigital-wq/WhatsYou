'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { LogoMark } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { ApiError, apiFetch } from '@/lib/api-client';

export default function SignupPage() {
  const router = useRouter();
  const [config, setConfig] = useState<{ enabled: boolean; trialDays: number } | null>(null);
  const [form, setForm] = useState({ businessName: '', name: '', email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ enabled: boolean; trialDays: number }>('/auth/signup', { skipAuthRefresh: true })
      .then(setConfig)
      .catch(() => setConfig({ enabled: false, trialDays: 0 }));
  }, []);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ email: string }>('/auth/signup', {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify(form),
      });
      router.replace(`/login?welcome=1&email=${encodeURIComponent(res.email)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your account.');
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[25rem] animate-sheet-in">
        <div className="mb-7 flex flex-col items-center text-center">
          <LogoMark size={60} />
          <h1 className="mt-5 font-display text-[1.75rem] font-bold tracking-[-0.025em]">Start your free trial</h1>
          <p className="mt-1.5 max-w-[32ch] text-[0.9375rem] text-muted-foreground">
            {config?.enabled
              ? `An AI assistant that answers your WhatsApp customers. Free for ${config.trialDays} days, no card needed.`
              : 'An AI assistant that answers your WhatsApp customers.'}
          </p>
        </div>

        <div className="glass-strong rounded-3xl p-6 sm:p-7">
          {config && !config.enabled ? (
            <div className="space-y-4 text-center">
              <Notice tone="info">Sign-up is by invitation. Contact us and we’ll set up your workspace.</Notice>
              <Link href="/login" className="text-[0.875rem] font-medium text-primary hover:underline">
                Back to sign in
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {error && <Notice tone="error">{error}</Notice>}
              <div className="space-y-1.5">
                <Label htmlFor="su-business">Business name</Label>
                <Input id="su-business" required maxLength={120} autoComplete="organization" value={form.businessName} onChange={set('businessName')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="su-name">Your name</Label>
                <Input id="su-name" required maxLength={120} autoComplete="name" value={form.name} onChange={set('name')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="su-email">Work email</Label>
                <Input id="su-email" type="email" required autoComplete="email" placeholder="you@company.com" value={form.email} onChange={set('email')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="su-password">Password</Label>
                <Input
                  id="su-password"
                  type="password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={set('password')}
                />
                <p className="text-[0.75rem] text-muted-foreground">At least 10 characters, with an upper case letter, a lower case letter and a number.</p>
              </div>
              <Button type="submit" size="lg" className="mt-2 w-full" disabled={loading || !config}>
                {loading ? <Loader2 className="animate-spin" /> : null}
                {loading ? 'Creating your workspace' : 'Create account'}
              </Button>
              <p className="pt-1 text-center text-[0.875rem] text-muted-foreground">
                Already have an account?{' '}
                <Link href="/login" className="font-medium text-primary hover:underline">
                  Sign in
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
