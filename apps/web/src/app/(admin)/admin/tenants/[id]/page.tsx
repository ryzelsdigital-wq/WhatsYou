'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

interface PlanRow {
  id: string;
  name: string;
}

interface TenantDetail {
  id: string;
  name: string;
  slug: string;
  status: string;
  planId: string;
  businessName: string;
  businessDescription: string | null;
  timezone: string;
  overrideMonthlyReplies: number | null;
  overrideMaxDocuments: number | null;
  overrideMaxNumbers: number | null;
  limits: { monthlyReplies: number; maxDocuments: number; maxNumbers: number };
  usageHistory: Array<{
    periodKey: string;
    aiRepliesUsed: number;
    documentsCount: number;
    numbersCount: number;
    limitReachedNotifiedAt: string | null;
  }>;
}

export default function AdminTenantDetailPage() {
  const params = useParams<{ id: string }>();
  const tenantId = params.id;

  const [tenant, setTenant] = useState<TenantDetail | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    businessName: '',
    planId: '',
    overrideMonthlyReplies: '',
    overrideMaxDocuments: '',
    overrideMaxNumbers: '',
  });

  const load = useCallback(async () => {
    try {
      const [detail, planList] = await Promise.all([
        apiFetch<TenantDetail>(`/admin/tenants/${tenantId}`),
        apiFetch<PlanRow[]>('/admin/plans'),
      ]);
      setTenant(detail);
      setPlans(planList);
      setForm({
        name: detail.name,
        businessName: detail.businessName,
        planId: detail.planId,
        overrideMonthlyReplies:
          detail.overrideMonthlyReplies !== null ? String(detail.overrideMonthlyReplies) : '',
        overrideMaxDocuments:
          detail.overrideMaxDocuments !== null ? String(detail.overrideMaxDocuments) : '',
        overrideMaxNumbers:
          detail.overrideMaxNumbers !== null ? String(detail.overrideMaxNumbers) : '',
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load tenant.');
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/admin/tenants/${tenantId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name,
          businessName: form.businessName,
          planId: form.planId,
          overrideMonthlyReplies: form.overrideMonthlyReplies
            ? Number(form.overrideMonthlyReplies)
            : null,
          overrideMaxDocuments: form.overrideMaxDocuments
            ? Number(form.overrideMaxDocuments)
            : null,
          overrideMaxNumbers: form.overrideMaxNumbers ? Number(form.overrideMaxNumbers) : null,
        }),
      });
      setMessage('Tenant settings and limits saved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update tenant.');
    } finally {
      setSaving(false);
    }
  }

  if (!tenant) {
    return <p className="text-sm text-muted-foreground">{error ?? 'Loading tenant...'}</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/admin/tenants">
            <Button variant="outline" size="sm">
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
              Back
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold">{tenant.name}</h1>
            <p className="text-xs text-muted-foreground">{tenant.slug}</p>
          </div>
        </div>
        <Badge variant={tenant.status === 'SUSPENDED' ? 'destructive' : 'default'}>
          {tenant.status}
        </Badge>
      </div>

      {message && (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Plan & Limit Overrides</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Tenant Name</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Business Name</Label>
              <Input
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Assigned Plan</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                value={form.planId}
                onChange={(e) => setForm({ ...form, planId: e.target.value })}
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Override Monthly Replies (blank = plan default)</Label>
              <Input
                type="number"
                min={0}
                value={form.overrideMonthlyReplies}
                onChange={(e) => setForm({ ...form, overrideMonthlyReplies: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Override Max Documents</Label>
              <Input
                type="number"
                min={0}
                value={form.overrideMaxDocuments}
                onChange={(e) => setForm({ ...form, overrideMaxDocuments: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Override Max WhatsApp Numbers</Label>
              <Input
                type="number"
                min={1}
                value={form.overrideMaxNumbers}
                onChange={(e) => setForm({ ...form, overrideMaxNumbers: e.target.value })}
              />
            </div>
            <div className="flex justify-end md:col-span-2">
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Monthly Usage History</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-left text-sm">
            <thead className="border-b text-xs uppercase text-muted-foreground">
              <tr>
                <th className="pb-2">Billing Period</th>
                <th className="pb-2">AI Replies Used</th>
                <th className="pb-2">Documents</th>
                <th className="pb-2">Numbers</th>
                <th className="pb-2">Quota Alert Sent</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {tenant.usageHistory.map((row) => (
                <tr key={row.periodKey}>
                  <td className="py-2 font-mono">{row.periodKey}</td>
                  <td className="py-2">
                    {row.aiRepliesUsed} / {tenant.limits.monthlyReplies}
                  </td>
                  <td className="py-2">
                    {row.documentsCount} / {tenant.limits.maxDocuments}
                  </td>
                  <td className="py-2">
                    {row.numbersCount} / {tenant.limits.maxNumbers}
                  </td>
                  <td className="py-2 text-xs text-muted-foreground">
                    {row.limitReachedNotifiedAt
                      ? new Date(row.limitReachedNotifiedAt).toLocaleString()
                      : 'No'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
