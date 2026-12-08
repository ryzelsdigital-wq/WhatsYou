'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { starterFlowGraph, type FlowDto, type FlowSummaryDto } from '@replymate/shared';
import { ChevronRight, Loader2, Plus, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IconTile, ListGroup } from '@/components/ui/list';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';

function triggerText(f: FlowSummaryDto): string {
  if (f.trigger === 'NEW_CUSTOMER') return 'Starts on a new customer’s first message';
  const words = (f.keywords ?? '').split(',').map((k) => k.trim()).filter(Boolean);
  return words.length ? `Starts when someone sends “${words.slice(0, 3).join('”, “')}”${words.length > 3 ? '…' : ''}` : 'Add a keyword to start';
}

export default function FlowsPage() {
  const router = useRouter();
  const [flows, setFlows] = useState<FlowSummaryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    apiFetch<FlowSummaryDto[]>('/flows')
      .then(setFlows)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Could not load flows.'));
  }, []);

  useEffect(load, [load]);

  async function createFlow() {
    setCreating(true);
    setError(null);
    try {
      const flow = await apiFetch<FlowDto>('/flows', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Main menu',
          enabled: false,
          trigger: 'KEYWORD',
          keywords: 'menu',
          graph: starterFlowGraph(),
        }),
      });
      router.push(`/dashboard/flows/${flow.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the flow.');
      setCreating(false);
    }
  }

  async function toggle(f: FlowSummaryDto, enabled: boolean) {
    setFlows((prev) => prev?.map((x) => (x.id === f.id ? { ...x, enabled } : x)) ?? prev);
    try {
      await apiFetch(`/flows/${f.id}/enabled`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
      // Turning on a welcome flow turns off any other one, so refresh
      if (enabled && f.trigger === 'NEW_CUSTOMER') load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not change the flow.');
      load();
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PageHeader
        title="Flows"
        description="Guide customers with numbered menus, questions and follow-ups. Your assistant steps in whenever they ask something else."
        actions={
          <Button onClick={createFlow} disabled={creating}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            New flow
          </Button>
        }
      />

      {error && <Notice tone="error">{error}</Notice>}

      {flows === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : flows.length === 0 ? (
        <div className="glass flex flex-col items-center rounded-[1.375rem] px-6 py-14 text-center">
          <IconTile icon={Workflow} tone="indigo" />
          <p className="mt-4 text-[1.0625rem] font-semibold">No flows yet</p>
          <p className="mt-1 max-w-sm text-[0.875rem] leading-snug text-muted-foreground">
            Start with a ready-made menu: prices, place an order, and talk to your team. Change anything you like.
          </p>
          <Button className="mt-5" onClick={createFlow} disabled={creating}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Create your first flow
          </Button>
        </div>
      ) : (
        <ListGroup footer="Flows run before your assistant. A keyword always starts its flow, even in the middle of another one.">
          {flows.map((f) => (
            <div key={f.id} className="flex min-h-[4.25rem] items-center gap-3 px-4 py-3">
              <Link href={`/dashboard/flows/${f.id}`} className="group flex min-w-0 flex-1 items-center gap-3">
                <IconTile icon={Workflow} tone={f.enabled ? 'indigo' : 'gray'} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.9375rem] font-medium group-hover:text-primary">{f.name}</p>
                  <p className="truncate text-[0.8125rem] text-muted-foreground">{triggerText(f)}</p>
                </div>
                <span className="hidden shrink-0 text-[0.8125rem] tabular-nums text-muted-foreground sm:block">
                  Used {f.runsCount} {f.runsCount === 1 ? 'time' : 'times'}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
              </Link>
              <Switch aria-label={`Turn ${f.name} on or off`} checked={f.enabled} onCheckedChange={(v) => toggle(f, v)} />
            </div>
          ))}
        </ListGroup>
      )}
    </div>
  );
}
