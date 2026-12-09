'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, FileText } from 'lucide-react';
import type { BillingInterval, BillingOverviewDto, BillingPlanDto, CheckoutSessionDto } from '@replymate/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ListGroup, ListRow } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { ApiError, apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface PaddleGlobal {
  Environment: { set: (env: 'sandbox') => void };
  Initialize: (opts: { token: string; eventCallback?: (e: { name?: string }) => void }) => void;
  Checkout: { open: (opts: Record<string, unknown>) => void };
}

let paddleReady: Promise<PaddleGlobal> | null = null;
/** Loads Paddle.js once. */
function loadPaddle(token: string, environment: 'sandbox' | 'production', onEvent: (name: string) => void): Promise<PaddleGlobal> {
  if (!paddleReady) {
    paddleReady = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
      s.async = true;
      s.onload = () => {
        const P = (window as unknown as { Paddle?: PaddleGlobal }).Paddle;
        if (!P) return reject(new Error('Paddle did not load.'));
        if (environment === 'sandbox') P.Environment.set('sandbox');
        P.Initialize({ token, eventCallback: (e) => e.name && onEvent(e.name) });
        resolve(P);
      };
      s.onerror = () => {
        paddleReady = null;
        reject(new Error('Could not load the payment window. Check your connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return paddleReady;
}

const money = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-[0.875rem]">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">
          {used.toLocaleString()} <span className="text-muted-foreground">of {limit.toLocaleString()}</span>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-fill/15">
        <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-destructive' : pct >= 80 ? 'bg-warning' : 'bg-primary')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function statusLine(b: BillingOverviewDto): { tone: 'info' | 'warning' | 'error' | 'success'; text: string } | null {
  const sub = b.subscription;
  if (sub?.status === 'past_due') return { tone: 'warning', text: 'Your last payment didn’t go through. Update your payment method to keep the assistant replying.' };
  if (sub?.status === 'paused') return { tone: 'error', text: 'Your subscription is paused. The assistant isn’t replying to customers.' };
  if (sub?.status === 'canceled') return { tone: 'error', text: 'Your subscription has ended. Choose a plan to turn the assistant back on.' };
  if (sub?.cancelAtPeriodEnd && sub.currentPeriodEnd) return { tone: 'warning', text: `Your subscription ends on ${day(sub.currentPeriodEnd)}.` };
  if (sub?.status === 'active') return null;
  if (b.status === 'TRIAL' && b.trialEndsAt) {
    const left = Math.ceil((new Date(b.trialEndsAt).getTime() - Date.now()) / 86_400_000);
    return left > 0
      ? { tone: 'info', text: `Free trial: ${left} day${left === 1 ? '' : 's'} left (until ${day(b.trialEndsAt)}). Choose a plan to keep the assistant replying after that.` }
      : { tone: 'error', text: 'Your free trial has ended. Choose a plan to turn the assistant back on. Your chats, contacts and knowledge are kept.' };
  }
  return null;
}

export function BillingSection({ isOwner }: { isOwner: boolean }) {
  const [b, setB] = useState<BillingOverviewDto | null>(null);
  const [interval, setPeriod] = useState<BillingInterval>('month');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  const load = useCallback(() => {
    apiFetch<BillingOverviewDto>('/billing')
      .then((o) => {
        setB(o);
        if (o.subscription?.interval === 'year') setPeriod('year');
      })
      .catch(() => setMessage({ tone: 'error', text: 'Could not load billing.' }));
  }, []);
  useEffect(load, [load]);

  async function choose(plan: BillingPlanDto) {
    if (!b) return;
    setBusy(plan.id);
    setMessage(null);
    try {
      const res = await apiFetch<CheckoutSessionDto | { changed: true }>('/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ planId: plan.id, interval }),
      });
      if ('changed' in res) {
        setMessage({ tone: 'success', text: `You’re now on ${plan.name}. The difference is charged or credited right away.` });
        load();
        return;
      }
      const paddle = await loadPaddle(res.clientToken, res.environment, (name) => {
        if (name === 'checkout.completed') {
          setMessage({ tone: 'success', text: 'Payment received. Your plan updates in a few seconds.' });
          window.setTimeout(load, 4000);
        }
      });
      paddle.Checkout.open({
        items: [{ priceId: res.priceId, quantity: 1 }],
        customer: { email: res.customerEmail },
        customData: res.customData,
        settings: { displayMode: 'overlay', theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light' },
      });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError || err instanceof Error ? err.message : 'Could not start checkout.' });
    } finally {
      setBusy(null);
    }
  }

  async function portal() {
    setBusy('portal');
    try {
      const { url } = await apiFetch<{ url: string }>('/billing/portal', { method: 'POST' });
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not open the billing portal.' });
    } finally {
      setBusy(null);
    }
  }

  async function invoice(id: string) {
    setBusy(id);
    try {
      const { url } = await apiFetch<{ url: string }>(`/billing/invoices/${id}`);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Could not get the invoice.' });
    } finally {
      setBusy(null);
    }
  }

  if (!b) return message ? <Notice tone="error">{message.text}</Notice> : <p className="text-sm text-muted-foreground">Loading…</p>;
  const current = b.plans.find((p) => p.id === b.currentPlanId);
  const status = statusLine(b);
  const anyYearly = b.plans.some((p) => p.priceYearlyCents > 0);
  const live = ['active', 'trialing', 'past_due'].includes(b.subscription?.status ?? '');

  return (
    <div className="space-y-7">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {status && <Notice tone={status.tone}>{status.text}</Notice>}

      <div className="glass rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[0.8125rem] text-muted-foreground">Current plan</p>
            <p className="mt-0.5 text-[1.5rem] font-semibold tracking-tight">{current?.name ?? 'Plan'}</p>
            <p className="mt-1 text-[0.875rem] text-muted-foreground">
              {b.subscription && live
                ? `${b.subscription.interval === 'year' ? 'Yearly' : 'Monthly'} subscription${
                    b.subscription.currentPeriodEnd ? ` · ${b.subscription.cancelAtPeriodEnd ? 'ends' : 'renews'} ${day(b.subscription.currentPeriodEnd)}` : ''
                  }`
                : b.status === 'TRIAL'
                  ? 'Free trial'
                  : b.managedByAgency
                    ? 'Billed by your account manager'
                    : ''}
            </p>
          </div>
          {isOwner && b.subscription && b.paddle.enabled && (
            <Button variant="outline" disabled={busy === 'portal'} onClick={() => void portal()}>
              <ExternalLink /> Payment method and cancel
            </Button>
          )}
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <Meter label="AI replies this month" used={b.usage.aiRepliesUsed} limit={b.usage.monthlyReplies} />
          <Meter label="Documents" used={b.usage.documents} limit={b.usage.maxDocuments} />
          <Meter label="Team seats" used={b.usage.teamMembers} limit={b.usage.maxTeamMembers} />
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="px-1 text-[1.0625rem] font-semibold">Plans</h2>
          {anyYearly && (
            <Segmented
              size="sm"
              aria-label="Billing period"
              value={interval}
              onChange={setPeriod}
              options={[
                { value: 'month', label: 'Monthly' },
                { value: 'year', label: 'Yearly' },
              ]}
            />
          )}
        </div>
        {!b.paddle.enabled && (
          <Notice>Online payments aren’t switched on for this workspace yet. To change your plan, contact your account manager.</Notice>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {b.plans.map((p) => {
            const isCurrent = p.id === b.currentPlanId && (b.status !== 'TRIAL' || live);
            const yearly = interval === 'year' && p.priceYearlyCents > 0;
            const price = yearly ? p.priceYearlyCents : p.priceMonthlyCents;
            const buyable = interval === 'year' ? p.canBuyYearly : p.canBuyMonthly;
            const sameInterval = (b.subscription?.interval ?? 'month') === interval;
            return (
              <div
                key={p.id}
                className={cn('glass flex flex-col rounded-2xl p-5', isCurrent && 'ring-2 ring-primary/60')}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[1.0625rem] font-semibold">{p.name}</p>
                  {isCurrent && <Badge>Current</Badge>}
                  {!isCurrent && p.id === b.currentPlanId && b.status === 'TRIAL' && <Badge variant="secondary">Your trial</Badge>}
                </div>
                <p className="mt-2 text-[1.75rem] font-semibold tracking-tight tabular-nums">
                  {price > 0 ? money(price, p.currency) : 'Free'}
                  {price > 0 && <span className="text-[0.875rem] font-normal text-muted-foreground"> / {yearly ? 'year' : 'month'}</span>}
                </p>
                {yearly && p.priceMonthlyCents > 0 && p.priceYearlyCents < p.priceMonthlyCents * 12 && (
                  <p className="text-[0.8125rem] text-[hsl(135_60%_32%)] dark:text-success">
                    Save {money(p.priceMonthlyCents * 12 - p.priceYearlyCents, p.currency)} a year
                  </p>
                )}
                {p.description && <p className="mt-2 text-[0.875rem] text-muted-foreground">{p.description}</p>}
                <ul className="mt-4 flex-1 space-y-1.5 text-[0.875rem]">
                  {[
                    `${p.monthlyReplies.toLocaleString()} AI replies a month`,
                    `${p.maxDocuments.toLocaleString()} knowledge documents`,
                    `${p.maxTeamMembers} team seat${p.maxTeamMembers === 1 ? '' : 's'}`,
                    `${p.maxLeads.toLocaleString()} contacts`,
                  ].map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      {f}
                    </li>
                  ))}
                </ul>
                {isOwner && b.paddle.enabled && (
                  <Button
                    className="mt-5 w-full"
                    variant={isCurrent ? 'secondary' : 'default'}
                    disabled={!buyable || busy !== null || (isCurrent && sameInterval)}
                    onClick={() => void choose(p)}
                  >
                    {busy === p.id
                      ? 'Opening…'
                      : isCurrent && sameInterval
                        ? 'Your plan'
                        : !buyable
                          ? 'Not available online'
                          : live
                            ? `Switch to ${p.name}`
                            : `Choose ${p.name}`}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {b.transactions.length > 0 && (
        <ListGroup title="Payments">
          {b.transactions.map((t) => (
            <ListRow
              key={t.id}
              label={`${money(t.amountCents, t.currency)} · ${day(t.billedAt)}`}
              description={[t.description, t.invoiceNumber].filter(Boolean).join(' · ') || undefined}
            >
              <div className="flex items-center gap-2">
                <Badge variant={t.status === 'completed' || t.status === 'paid' ? 'success' : 'secondary'}>{t.status}</Badge>
                {isOwner && (
                  <Button size="sm" variant="ghost" disabled={busy === t.id} onClick={() => void invoice(t.id)} aria-label="Download invoice">
                    <FileText /> Invoice
                  </Button>
                )}
              </div>
            </ListRow>
          ))}
        </ListGroup>
      )}
    </div>
  );
}
