'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, ExternalLink, Plus, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

interface PlanRow {
  id: string;
  name: string;
  slug: string;
  monthlyReplies: number;
  maxDocuments: number;
  maxNumbers: number;
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  businessName: string;
  status: 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';
  plan: { id: string; name: string; slug: string };
  limits: { monthlyReplies: number; maxDocuments: number; maxNumbers: number };
  owner: { id: string; email: string; name: string; status: string; totpEnabled?: boolean } | null;
  currentUsage: { periodKey: string; aiRepliesUsed: number; documentsCount: number; numbersCount: number };
}

export default function AdminTenantsPage() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [form, setForm] = useState({
    name: '',
    businessName: '',
    planId: '',
    ownerName: '',
    ownerEmail: '',
    status: 'ACTIVE' as 'TRIAL' | 'ACTIVE',
    overrideMonthlyReplies: '',
    overrideMaxDocuments: '',
    overrideMaxNumbers: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (statusFilter) qs.set('status', statusFilter);

      const [tenantsRes, plansRes] = await Promise.all([
        apiFetch<{ items: TenantRow[] }>(`/admin/tenants?${qs.toString()}`),
        apiFetch<PlanRow[]>('/admin/plans'),
      ]);
      setTenants(tenantsRes.items);
      setPlans(plansRes);
      if (!form.planId && plansRes[0]) {
        setForm((prev) => ({ ...prev, planId: plansRes[0]!.id }));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load tenants.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, form.planId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateTenant(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);
    setInviteLink(null);
    setCopiedInvite(false);
    try {
      const created = await apiFetch<{ inviteUrl?: string }>('/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          businessName: form.businessName || form.name,
          planId: form.planId,
          status: form.status,
          ownerName: form.ownerName,
          ownerEmail: form.ownerEmail,
          overrideMonthlyReplies: form.overrideMonthlyReplies
            ? Number(form.overrideMonthlyReplies)
            : null,
          overrideMaxDocuments: form.overrideMaxDocuments
            ? Number(form.overrideMaxDocuments)
            : null,
          overrideMaxNumbers: form.overrideMaxNumbers ? Number(form.overrideMaxNumbers) : null,
        }),
      });
      setShowCreate(false);
      setForm((prev) => ({
        ...prev,
        name: '',
        businessName: '',
        ownerName: '',
        ownerEmail: '',
        overrideMonthlyReplies: '',
        overrideMaxDocuments: '',
        overrideMaxNumbers: '',
      }));
      setInviteLink(created.inviteUrl ?? null);
      setBanner('Tenant created! Share or open the Set-Password link below (also sent to Mailpit).');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create tenant.');
    }
  }

  async function handleToggleSuspend(tenant: TenantRow) {
    const nextStatus = tenant.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    await apiFetch(`/admin/tenants/${tenant.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadData();
  }

  async function handleResendInvite(tenantId: string) {
    setBanner(null);
    setInviteLink(null);
    setCopiedInvite(false);
    try {
      const res = await apiFetch<{ inviteUrl?: string }>(`/admin/tenants/${tenantId}/resend-invite`, {
        method: 'POST',
      });
      setInviteLink(res.inviteUrl ?? null);
      setBanner('New Set-Password invite link generated (also sent to Mailpit).');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not resend invite.');
    }
  }

  async function handleReset2fa(tenantId: string) {
    setError(null);
    setBanner(null);
    try {
      await apiFetch(`/admin/tenants/${tenantId}/reset-2fa`, { method: 'POST' });
      setBanner('Authenticator 2FA reset. User will scan a new QR/key on next sign-in.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reset Authenticator 2FA.');
    }
  }

  async function handleCopyInvite() {
    if (!inviteLink) return;
    await navigator.clipboard.writeText(inviteLink);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Accounts &amp; Invitations</h1>
          <p className="text-sm text-muted-foreground">
            Create individual user accounts, send invitation links, look up accounts, and manage status.
          </p>
        </div>
        <Button onClick={() => setShowCreate((v) => !v)}>
          <Plus className="mr-2 h-4 w-4" />
          Invite User / Create Account
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {banner && (
        <div className="space-y-2 rounded-md border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary">
          <div>{banner}</div>
          {inviteLink && (
            <div className="flex flex-wrap items-center gap-2 rounded bg-white p-2 text-xs text-slate-800">
              <code className="max-w-full flex-1 break-all font-mono">{inviteLink}</code>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCopyInvite()}>
                {copiedInvite ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                {copiedInvite ? 'Copied' : 'Copy Link'}
              </Button>
              <a href={inviteLink} target="_blank" rel="noreferrer">
                <Button type="button" size="sm">
                  <ExternalLink className="mr-1 h-3.5 w-3.5" />
                  Open Set Password
                </Button>
              </a>
            </div>
          )}
        </div>
      )}

      {showCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create Account &amp; Send Invitation</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateTenant} className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>User Full Name</Label>
                <Input
                  required
                  placeholder="Sara Khan"
                  value={form.ownerName}
                  onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Email Address (receives invite link)</Label>
                <Input
                  type="email"
                  required
                  placeholder="sara@acmedental.pk"
                  value={form.ownerEmail}
                  onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Business / App Name</Label>
                <Input
                  required
                  placeholder="Acme Dental Clinic"
                  value={form.name}
                  onChange={(e) =>
                    setForm({ ...form, name: e.target.value, businessName: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label>Plan</Label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                  value={form.planId}
                  onChange={(e) => setForm({ ...form, planId: e.target.value })}
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.monthlyReplies} replies, {p.maxDocuments} docs, {p.maxNumbers} nums)
                    </option>
                  ))}
                </select>
              </div>
              <details className="rounded-md border bg-slate-50/60 p-3 md:col-span-2">
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                  Optional: Public Display Name, Initial Status &amp; Custom Limit Overrides
                </summary>
                <div className="mt-3 grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Customer-Facing Business Name</Label>
                    <Input
                      placeholder="Defaults to Business / App Name"
                      value={form.businessName}
                      onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Initial Status</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value as 'ACTIVE' | 'TRIAL' })}
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="TRIAL">TRIAL</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Override Monthly Replies (optional)</Label>
                    <Input
                      type="number"
                      min={0}
                      placeholder="Use plan default"
                      value={form.overrideMonthlyReplies}
                      onChange={(e) => setForm({ ...form, overrideMonthlyReplies: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Override Max Docs</Label>
                      <Input
                        type="number"
                        min={0}
                        placeholder="Default"
                        value={form.overrideMaxDocuments}
                        onChange={(e) => setForm({ ...form, overrideMaxDocuments: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Override Max Numbers</Label>
                      <Input
                        type="number"
                        min={1}
                        placeholder="Default"
                        value={form.overrideMaxNumbers}
                        onChange={(e) => setForm({ ...form, overrideMaxNumbers: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              </details>
              <div className="flex justify-end gap-2 md:col-span-2">
                <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit">Create &amp; Send Invite</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="mb-4 flex flex-wrap gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search workspace or owner email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="h-9 rounded-md border border-input bg-card px-3 text-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="TRIAL">TRIAL</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </select>
            <Button variant="outline" size="sm" onClick={() => void loadData()}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading tenants...</p>
          ) : tenants.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No tenants found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="pb-3 pr-4">Tenant</th>
                    <th className="pb-3 pr-4">Plan</th>
                    <th className="pb-3 pr-4">Status</th>
                    <th className="pb-3 pr-4">Owner</th>
                    <th className="pb-3 pr-4">Monthly Replies</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tenants.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4">
                        <div className="font-medium">{t.name}</div>
                        <div className="text-xs text-muted-foreground">{t.slug}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant="secondary">{t.plan.name}</Badge>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={
                            t.status === 'SUSPENDED'
                              ? 'destructive'
                              : t.status === 'TRIAL'
                                ? 'warning'
                                : 'default'
                          }
                        >
                          {t.status}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4">
                        {t.owner ? (
                          <div>
                            <div>{t.owner.email}</div>
                            <div className="text-xs text-muted-foreground">{t.owner.status}</div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs">
                        {t.currentUsage.aiRepliesUsed} / {t.limits.monthlyReplies}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex gap-2">
                          <Link href={`/admin/tenants/${t.id}`}>
                            <Button variant="outline" size="sm">
                              Edit / Usage
                            </Button>
                          </Link>
                          {t.owner?.status === 'PENDING_INVITE' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleResendInvite(t.id)}
                            >
                              Get Invite Link
                            </Button>
                          )}
                          {t.owner?.totpEnabled && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleReset2fa(t.id)}
                            >
                              Reset 2FA
                            </Button>
                          )}
                          <Button
                            variant={t.status === 'SUSPENDED' ? 'default' : 'destructive'}
                            size="sm"
                            onClick={() => void handleToggleSuspend(t)}
                          >
                            {t.status === 'SUSPENDED' ? 'Activate' : 'Suspend'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
