'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@replymate/shared';
import { Check, Copy, MessageSquareCode, ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            {step === 'credentials' ? (
              <MessageSquareCode className="h-6 w-6" />
            ) : (
              <ShieldCheck className="h-6 w-6" />
            )}
          </div>
          <CardTitle className="text-2xl">
            {step === 'credentials'
              ? 'Sign in to ReplyMate'
              : authMethod === 'TOTP_SETUP'
                ? 'Set Up Authenticator App'
                : 'Authenticator Verification'}
          </CardTitle>
          <CardDescription>
            {step === 'credentials'
              ? 'AI-powered WhatsApp customer service & sales agent'
              : authMethod === 'TOTP_SETUP'
                ? `First-time 2FA setup for ${email}`
                : 'Enter the live 6-digit code from your Authenticator app'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}
          {info && (
            <div className="mb-4 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-primary">
              {info}
            </div>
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
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Verifying...' : 'Continue'}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              {authMethod === 'TOTP_SETUP' && totpSetup && (
                <div className="space-y-3 rounded-lg border bg-white p-3">
                  <div className="flex justify-center">
                    <QRCodeSVG value={totpSetup.otpauthUrl} size={170} level="M" marginSize={3} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Manual Setup Key</Label>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 break-all rounded border bg-slate-50 px-2 py-1 font-mono text-[11px]">
                        {totpSetup.secret}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void copyText(totpSetup.secret, 'key')}
                      >
                        {copiedField === 'key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Authenticator Link (`otpauth://`)</Label>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 truncate rounded border bg-slate-50 px-2 py-1 font-mono text-[11px]">
                        {totpSetup.otpauthUrl}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void copyText(totpSetup.otpauthUrl, 'uri')}
                      >
                        {copiedField === 'uri' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="otp">6-digit Authenticator code</Label>
                <Input
                  id="otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="000000"
                  className="text-center text-lg tracking-widest"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>
              <Button type="submit" className="w-full" disabled={loading || otpCode.length !== 6}>
                {loading ? 'Signing in...' : 'Verify & Sign In'}
              </Button>
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setStep('credentials');
                    setOtpCode('');
                    setTotpSetup(null);
                    setError(null);
                  }}
                >
                  Back to password
                </button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
