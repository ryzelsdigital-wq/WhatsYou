'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Check, Copy, KeyRound, ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

interface InvitePreview {
  email: string;
  name: string;
  businessName: string;
  expiresAt: string;
}

interface AcceptInviteResult {
  message: string;
  email: string;
  totpSecret: string;
  otpauthUrl: string;
}

function AcceptInviteContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<AcceptInviteResult | null>(null);
  const [copiedField, setCopiedField] = useState<'key' | 'uri' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('Invite token is missing.');
      setLoading(false);
      return;
    }
    apiFetch<InvitePreview>(`/auth/invite/${encodeURIComponent(token)}`, { skipAuthRefresh: true })
      .then((data) => {
        setPreview(data);
        setName(data.name);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Invite link is invalid or expired.');
      })
      .finally(() => setLoading(false));
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<AcceptInviteResult>('/auth/accept-invite', {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({ token, name, password }),
      });
      setCompleted(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to activate account.');
    } finally {
      setSubmitting(false);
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
            {completed ? <ShieldCheck className="h-6 w-6" /> : <KeyRound className="h-6 w-6" />}
          </div>
          <CardTitle>
            {completed ? 'Connect Your Authenticator App' : 'Set Up Your ReplyMate Account'}
          </CardTitle>
          <CardDescription>
            {completed
              ? 'Save this key in Google Authenticator, Authy, or Microsoft Authenticator for your 6-digit login codes.'
              : preview
                ? `Activate workspace access for ${preview.businessName}`
                : 'Confirm your workspace invitation'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-center text-sm text-muted-foreground">Validating invite...</p>
          ) : completed ? (
            <div className="space-y-4">
              <div className="flex justify-center rounded-xl border bg-white p-4">
                <QRCodeSVG value={completed.otpauthUrl} size={190} level="M" marginSize={3} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Manual Authenticator Setup Key</Label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 break-all rounded border bg-slate-50 px-2.5 py-2 font-mono text-xs">
                    {completed.totpSecret}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText(completed.totpSecret, 'key')}
                  >
                    {copiedField === 'key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Authenticator Link (`otpauth://`)</Label>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded border bg-slate-50 px-2.5 py-2 font-mono text-[11px]">
                    {completed.otpauthUrl}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText(completed.otpauthUrl, 'uri')}
                  >
                    {copiedField === 'uri' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
              <p className="text-center text-xs text-muted-foreground">
                Every time you sign in, enter the live 6-digit code shown in your Authenticator app.
              </p>
              <Link href="/login" className="block">
                <Button className="w-full">I&apos;ve Added It — Go to Sign In</Button>
              </Link>
            </div>
          ) : error && !preview ? (
            <div className="space-y-4 text-center">
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
              <Link href="/login" className="text-sm text-primary hover:underline">
                Return to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}
              <div className="space-y-1.5">
                <Label>Email</Label>
                <Input value={preview?.email ?? ''} disabled />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="name">Your Name</Label>
                <Input
                  id="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">New Password</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  placeholder="Min 10 chars, upper, lower, number"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirmPassword">Confirm Password</Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Activating...' : 'Set Password & Generate Authenticator Key'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
          Loading...
        </div>
      }
    >
      <AcceptInviteContent />
    </Suspense>
  );
}
