'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import { Check, Copy, Loader2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { LogoMark } from '@/components/brand/logo';
import { Notice } from '@/components/ui/notice';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

interface LoginChallengeResponse {
  otpRequired: true;
  authMethod: 'TOTP' | 'TOTP_SETUP';
  challengeToken: string;
  expiresInSeconds: number;
  totpSetup?: {
    secret: string;
    otpauthUrl: string;
  };
}

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<'credentials' | 'otp'>('credentials');
  const [authMethod, setAuthMethod] = useState<'TOTP' | 'TOTP_SETUP'>('TOTP');
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [copiedField, setCopiedField] = useState<'key' | 'uri' | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [signupOpen, setSignupOpen] = useState(false);

  useEffect(() => {
    // Coming from sign-up: fill in the email and say what happens next
    const params = new URLSearchParams(window.location.search);
    const fromSignup = params.get('email');
    if (fromSignup) {
      setEmail(fromSignup);
      if (params.get('welcome') === '1') setInfo('Your workspace is ready. Sign in to finish setting up.');
    }
    apiFetch<{ enabled: boolean }>('/auth/signup', { skipAuthRefresh: true })
      .then((c) => setSignupOpen(c.enabled))
      .catch(() => setSignupOpen(false));
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const res = await apiFetch<LoginChallengeResponse>('/auth/login', {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({ email, password }),
      });
      setChallengeToken(res.challengeToken);
      setAuthMethod(res.authMethod ?? 'TOTP');
      setTotpSetup(res.totpSetup ?? null);
      setStep('otp');
      setInfo(
        res.authMethod === 'TOTP_SETUP'
          ? 'Scan the QR code or paste the key/link into your Authenticator app, then enter the 6-digit code.'
          : 'Open your Authenticator app and enter the current 6-digit code.',
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ user: AuthUserDto }>('/auth/verify-otp', {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({ challengeToken, code: otpCode }),
      });
      if (res.user.role === 'SUPER_ADMIN') {
        router.replace('/admin/tenants');
      } else {
        router.replace('/dashboard');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Invalid 6-digit code.');
    } finally {
      setLoading(false);
    }
  }

  async function copyText(val: string, field: 'key' | 'uri') {
    await navigator.clipboard.writeText(val);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[25rem] animate-sheet-in">
        <div className="mb-7 flex flex-col items-center text-center">
          <LogoMark size={60} />
          <h1 className="mt-5 font-display text-[1.75rem] font-bold tracking-[-0.025em]">
            {step === 'credentials'
              ? 'Sign in to Ryzels'
              : authMethod === 'TOTP_SETUP'
                ? 'Protect your account'
                : 'Enter your code'}
          </h1>
          <p className="mt-1.5 max-w-[30ch] text-[0.9375rem] text-muted-foreground">
            {step === 'credentials'
              ? 'Your AI assistant for WhatsApp.'
              : authMethod === 'TOTP_SETUP'
                ? 'Scan this code with an authenticator app, then enter the 6-digit code it shows.'
                : 'Open your authenticator app and enter the 6-digit code for Ryzels.'}
          </p>
        </div>

        <div className="glass-strong rounded-3xl p-6 sm:p-7">
          {error && (
            <Notice tone="error" className="mb-4">
              {error}
            </Notice>
          )}
          {info && (
            <Notice tone="info" className="mb-4">
              {info}
            </Notice>
          )}

          {step === 'credentials' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <Button type="submit" size="lg" className="mt-2 w-full" disabled={loading}>
                {loading ? <Loader2 className="animate-spin" /> : null}
                {loading ? 'Signing in' : 'Continue'}
              </Button>
              {signupOpen && (
                <p className="pt-1 text-center text-[0.875rem] text-muted-foreground">
                  New to Ryzels?{' '}
                  <Link href="/signup" className="font-medium text-primary hover:underline">
                    Start a free trial
                  </Link>
                </p>
              )}
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              {authMethod === 'TOTP_SETUP' && totpSetup && (
                <div className="space-y-3">
                  <div className="mx-auto w-fit rounded-2xl bg-white p-3 shadow-[0_8px_24px_-12px_hsl(0_0%_0%/0.35)]">
                    <QRCodeSVG value={totpSetup.otpauthUrl} size={176} level="M" marginSize={1} />
                  </div>
                  <div className="flex items-center gap-2 rounded-xl bg-fill/10 py-1.5 pl-3 pr-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.75rem] text-muted-foreground">Can't scan? Enter this key</p>
                      <code className="block truncate font-mono text-[0.8125rem]">{totpSetup.secret}</code>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void copyText(totpSetup.secret, 'key')}
                    >
                      {copiedField === 'key' ? <Check /> : <Copy />}
                      {copiedField === 'key' ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="otp" className="sr-only">
                  6-digit code
                </Label>
                <Input
                  id="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  autoFocus
                  placeholder="000000"
                  className="h-14 text-center font-display text-[1.75rem] font-semibold tracking-[0.5em] tabular-nums"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>
              <Button type="submit" size="lg" className="w-full" disabled={loading || otpCode.length !== 6}>
                {loading ? <Loader2 className="animate-spin" /> : null}
                {loading ? 'Verifying' : 'Verify and sign in'}
              </Button>
              <button
                type="button"
                className="mx-auto block text-[0.875rem] text-primary hover:underline"
                onClick={() => {
                  setStep('credentials');
                  setOtpCode('');
                  setTotpSetup(null);
                  setError(null);
                }}
              >
                Use a different account
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
