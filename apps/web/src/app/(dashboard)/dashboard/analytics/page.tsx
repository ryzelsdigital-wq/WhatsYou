'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LEAD_STATUSES, type AnalyticsDashboardDto } from '@replymate/shared';
import { BarChart3, HelpCircle, Send } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, apiFetch } from '@/lib/api-client';

export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AnalyticsDashboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [sendingSummary, setSendingSummary] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<AnalyticsDashboardDto>(`/analytics/summary?days=${days}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleTriggerDailySummary() {
    setSendingSummary(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/analytics/daily-summary/trigger', { method: 'POST' });
      setNotice('Daily summary queued for delivery to your Owner Alert WhatsApp number.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not trigger daily summary.');
    } finally {
      setSendingSummary(false);
    }
  }

  const maxDailyVolume = data
    ? Math.max(1, ...data.dailySeries.map((d) => d.inbound + d.outbound))
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Analytics & Reports</h1>
          <p className="text-sm text-muted-foreground">
            Track conversation volume, lead conversions, AI confidence, and knowledge gaps.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {([7, 30, 90] as const).map((windowDays) => (
            <Button
              key={windowDays}
              variant={days === windowDays ? 'default' : 'outline'}
              size="sm"
              onClick={() => setDays(windowDays)}
            >
              {windowDays}d
            </Button>
          ))}
          <Button
            variant="outline"
            size="sm"
            disabled={sendingSummary}
            onClick={() => void handleTriggerDailySummary()}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {sendingSummary ? 'Queueing...' : 'Send Daily Summary Now'}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary">
          {notice}
        </div>
      )}

      {loading || !data ? (
        <p className="text-sm text-muted-foreground">Loading analytics...</p>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Conversations</CardDescription>
                <CardTitle className="text-2xl">{data.overview.totalConversations}</CardTitle>
                <p className="text-xs text-muted-foreground">
                  {data.overview.aiActiveChats} AI &bull; {data.overview.humanHandoffs} Human
                </p>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Sales Leads & Conversion</CardDescription>
                <CardTitle className="text-2xl">
                  {data.overview.totalLeads}{' '}
                  <span className="text-base font-normal text-muted-foreground">
                    ({data.overview.conversionRatePct}%)
                  </span>
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  {data.overview.convertedLeads} converted &bull; {data.leadsByScore.HOT} hot
                </p>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Messages ({data.periodDays}d)</CardDescription>
                <CardTitle className="text-2xl">
                  {data.overview.inboundMessages + data.overview.outboundMessages}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  {data.overview.inboundMessages} in &bull; {data.overview.outboundMessages} out
                </p>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>AI Confidence & Usage ({data.periodDays}d)</CardDescription>
                <CardTitle className="text-2xl">
                  {data.overview.avgConfidencePct !== null
                    ? `${data.overview.avgConfidencePct}%`
                    : '—'}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  Est. LLM cost: ${data.overview.estimatedCostUsd.toFixed(4)}
                </p>
              </CardHeader>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <BarChart3 className="h-4 w-4 text-primary" />
                  Daily WhatsApp Activity (Last {data.periodDays} Days)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex h-48 items-end gap-1 border-b pb-2">
                  {data.dailySeries.slice(-30).map((point) => {
                    const total = point.inbound + point.outbound;
                    const heightPct = Math.max(4, Math.round((total / maxDailyVolume) * 100));
                    return (
                      <div
                        key={point.date}
                        title={`${point.date}: ${point.inbound} in, ${point.outbound} out, ${point.newLeads} leads`}
                        className="group flex flex-1 flex-col items-center justify-end gap-1"
                      >
                        <div
                          className="w-full rounded-t bg-primary/80 transition-all group-hover:bg-primary"
                          style={{ height: `${total === 0 ? 4 : heightPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
                  <span>{data.dailySeries.slice(-30)[0]?.date}</span>
                  <span>{data.dailySeries[data.dailySeries.length - 1]?.date}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle className="text-base">Lead Funnel</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {LEAD_STATUSES.map((status) => {
                  const count = data.leadsByStatus[status] ?? 0;
                  const pct =
                    data.overview.totalLeads > 0
                      ? Math.round((count / data.overview.totalLeads) * 100)
                      : 0;
                  return (
                    <div key={status} className="space-y-1 text-xs">
                      <div className="flex justify-between font-medium">
                        <span>{status}</span>
                        <span>
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full bg-emerald-600"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <HelpCircle className="h-4 w-4" />
                  Open Unanswered Questions ({data.overview.openUnansweredCount})
                </CardTitle>
                <CardDescription>
                  Add missing answers to your Knowledge Base to reduce human handoffs.
                </CardDescription>
              </div>
              <Link href="/dashboard/knowledge-base">
                <Button variant="outline" size="sm">
                  Open Knowledge Base
                </Button>
              </Link>
            </CardHeader>
            <CardContent>
              {data.topUnanswered.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open unanswered questions.</p>
              ) : (
                <div className="space-y-2">
                  {data.topUnanswered.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-3 rounded-md border p-2.5 text-sm"
                    >
                      <span>{u.questionText}</span>
                      <Badge variant="outline">{u.reason}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
