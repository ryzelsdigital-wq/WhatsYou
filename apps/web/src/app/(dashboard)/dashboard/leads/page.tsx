'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  LEAD_SCORES,
  LEAD_STATUSES,
  type ExportJobDto,
  type GoogleSheetIntegrationDto,
  type LeadDetailDto,
  type LeadItemDto,
  type LeadListResponseDto,
  type LeadScoreType,
  type LeadStatusType,
} from '@replymate/shared';
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Unlink,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiFetch } from '@/lib/api-client';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

const SCORE_VARIANT: Record<LeadScoreType, 'destructive' | 'warning' | 'secondary'> = {
  HOT: 'destructive',
  WARM: 'warning',
  COLD: 'secondary',
};

export default function LeadsCrmPage() {
  const [leads, setLeads] = useState<LeadItemDto[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [scoreFilter, setScoreFilter] = useState<string>('');
  const [search, setSearch] = useState('');

  const [selectedLead, setSelectedLead] = useState<LeadDetailDto | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    city: '',
    interest: '',
    budget: '',
    quantity: '',
    preferredTime: '',
    status: 'NEW' as LeadStatusType,
    score: 'COLD' as LeadScoreType,
    notes: '',
  });
  const [savingLead, setSavingLead] = useState(false);

  const [exportsList, setExportsList] = useState<ExportJobDto[]>([]);
  const [exporting, setExporting] = useState(false);

  const [sheets, setSheets] = useState<GoogleSheetIntegrationDto | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState('');
  const [sheetTabName, setSheetTabName] = useState('Leads');
  const [sheetsBusy, setSheetsBusy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (scoreFilter) qs.set('score', scoreFilter);
      if (search.trim()) qs.set('search', search.trim());

      const [leadsRes, exportRes, sheetsRes] = await Promise.all([
        apiFetch<LeadListResponseDto>(`/leads?${qs.toString()}`),
        apiFetch<ExportJobDto[]>('/leads/exports'),
        apiFetch<GoogleSheetIntegrationDto>('/sheets/config').catch(() => null),
      ]);

      setLeads(leadsRes.items);
      setTotal(leadsRes.total);
      setExportsList(exportRes);
      if (sheetsRes) {
        setSheets(sheetsRes);
        setSpreadsheetId(sheetsRes.spreadsheetId ?? '');
        setSheetTabName(sheetsRes.sheetTabName || 'Leads');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load leads.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, scoreFilter, search]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll while export or Sheets sync is active
  useEffect(() => {
    const activeExport = exportsList.some(
      (e) => e.status === 'PENDING' || e.status === 'PROCESSING',
    );
    const activeSync = sheets?.lastSyncStatus === 'SYNCING';
    if (!activeExport && !activeSync) return;
    const t = setInterval(() => {
      void loadAll();
    }, 2500);
    return () => clearInterval(t);
  }, [exportsList, sheets?.lastSyncStatus, loadAll]);

  async function selectLead(id: string) {
    setError(null);
    try {
      const detail = await apiFetch<LeadDetailDto>(`/leads/${id}`);
      setSelectedLead(detail);
      setEditForm({
        name: detail.name ?? '',
        city: detail.city ?? '',
        interest: detail.interest ?? '',
        budget: detail.budget ?? '',
        quantity: detail.quantity ?? '',
        preferredTime: detail.preferredTime ?? '',
        status: detail.status,
        score: detail.score,
        notes: detail.notes ?? '',
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load lead details.');
    }
  }

  async function handleSaveLead(e: FormEvent) {
    e.preventDefault();
    if (!selectedLead) return;
    setSavingLead(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/leads/${selectedLead.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim() || null,
          city: editForm.city.trim() || null,
          interest: editForm.interest.trim() || null,
          budget: editForm.budget.trim() || null,
          quantity: editForm.quantity.trim() || null,
          preferredTime: editForm.preferredTime.trim() || null,
          status: editForm.status,
          score: editForm.score,
          notes: editForm.notes.trim() || null,
        }),
      });
      setNotice('Lead updated.');
      await Promise.all([loadAll(), selectLead(selectedLead.id)]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update lead.');
    } finally {
      setSavingLead(false);
    }
  }

  async function handleExport(format: 'CSV' | 'XLSX') {
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/leads/exports', {
        method: 'POST',
        body: JSON.stringify({
          format,
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(scoreFilter ? { score: scoreFilter } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
        }),
      });
      setNotice(`${format} export queued — download link will appear below in a moment.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Export request failed.');
    } finally {
      setExporting(false);
    }
  }

  async function handleConnectGoogle() {
    setSheetsBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>('/sheets/oauth/url');
      window.location.href = res.url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not initiate Google OAuth.');
      setSheetsBusy(false);
    }
  }

  async function handleSaveSheetConfig(e: FormEvent) {
    e.preventDefault();
    setSheetsBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiFetch<GoogleSheetIntegrationDto>('/sheets/config', {
        method: 'PATCH',
        body: JSON.stringify({
          spreadsheetId: spreadsheetId.trim() || null,
          sheetTabName: sheetTabName.trim() || 'Leads',
          isEnabled: Boolean(spreadsheetId.trim() && sheets?.connected),
        }),
      });
      setSheets(updated);
      setNotice('Google Sheets settings saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save Google Sheets settings.');
    } finally {
      setSheetsBusy(false);
    }
  }

  async function handleSyncSheetsNow() {
    setSheetsBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/sheets/sync', { method: 'POST' });
      setNotice('Full Google Sheets sync queued.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sheets sync failed.');
    } finally {
      setSheetsBusy(false);
    }
  }

  async function handleDisconnectSheets() {
    setSheetsBusy(true);
    setError(null);
    try {
      const updated = await apiFetch<GoogleSheetIntegrationDto>('/sheets/disconnect', {
        method: 'POST',
      });
      setSheets(updated);
      setNotice('Google Sheets disconnected.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Disconnect failed.');
    } finally {
      setSheetsBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Sales Leads CRM</h1>
          <p className="text-sm text-muted-foreground">
            Automatically extracted from WhatsApp chats ({total} total leads).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={() => void handleExport('CSV')}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={() => void handleExport('XLSX')}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Export XLSX
          </Button>
          <Button variant="outline" size="sm" onClick={() => void loadAll()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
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

      {exportsList.length > 0 && (
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Recent Lead Exports</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 pb-3">
            {exportsList.slice(0, 5).map((job) => (
              <div
                key={job.id}
                className="flex items-center gap-2 rounded-md border bg-slate-50 px-3 py-1.5 text-xs"
              >
                <Badge variant="outline">{job.format}</Badge>
                <span>
                  {job.status}
                  {job.rowCount !== null ? ` (${job.rowCount} rows)` : ''}
                </span>
                {job.status === 'COMPLETED' ? (
                  <a
                    href={`${API_BASE}/leads/exports/${job.id}/download`}
                    className="font-medium text-primary hover:underline"
                  >
                    Download
                  </a>
                ) : job.status === 'PENDING' || job.status === 'PROCESSING' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {sheets && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  Google Sheets Sync
                </CardTitle>
                <CardDescription>
                  Automatically upsert leads by phone number whenever AI or agents update them.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={sheets.connected ? 'default' : 'secondary'}>
                  {sheets.connected ? `Connected (${sheets.googleEmail ?? 'Google'})` : 'Not Connected'}
                </Badge>
                {sheets.connected ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={sheetsBusy}
                    onClick={() => void handleDisconnectSheets()}
                  >
                    <Unlink className="mr-1 h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                ) : (
                  <Button size="sm" disabled={sheetsBusy} onClick={() => void handleConnectGoogle()}>
                    <ExternalLink className="mr-1 h-3.5 w-3.5" />
                    Connect Google Account
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSheetConfig} className="grid gap-3 md:grid-cols-12">
              <div className="space-y-1 md:col-span-6">
                <Label className="text-xs">Google Spreadsheet ID</Label>
                <Input
                  placeholder="Paste the ID from docs.google.com/spreadsheets/d/<ID>/edit"
                  value={spreadsheetId}
                  onChange={(e) => setSpreadsheetId(e.target.value)}
                />
              </div>
              <div className="space-y-1 md:col-span-3">
                <Label className="text-xs">Sheet Tab Name</Label>
                <Input
                  placeholder="Leads"
                  value={sheetTabName}
                  onChange={(e) => setSheetTabName(e.target.value)}
                />
              </div>
              <div className="flex items-end gap-2 md:col-span-3">
                <Button type="submit" variant="outline" size="sm" disabled={sheetsBusy}>
                  Save Config
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={sheetsBusy || !sheets.connected || !spreadsheetId.trim()}
                  onClick={() => void handleSyncSheetsNow()}
                >
                  Sync Now
                </Button>
              </div>
            </form>
            {(sheets.lastSyncAt || sheets.lastSyncError) && (
              <p className="mt-2 text-xs text-muted-foreground">
                Status: {sheets.lastSyncStatus}
                {sheets.lastSyncAt ? ` • Last synced ${new Date(sheets.lastSyncAt).toLocaleString()}` : ''}
                {sheets.lastSyncError ? ` • Error: ${sheets.lastSyncError}` : ''}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className={selectedLead ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search name, phone, city, interest..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select
                className="h-9 rounded-md border border-input bg-card px-2.5 text-sm"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                className="h-9 rounded-md border border-input bg-card px-2.5 text-sm"
                value={scoreFilter}
                onChange={(e) => setScoreFilter(e.target.value)}
              >
                <option value="">All Scores</option>
                {LEAD_SCORES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="py-6 text-sm text-muted-foreground">Loading leads...</p>
            ) : leads.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No leads captured yet. Leads are created automatically when customers message on WhatsApp.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="pb-2.5 pr-3">Customer</th>
                      <th className="pb-2.5 pr-3">Interest / City</th>
                      <th className="pb-2.5 pr-3">Status</th>
                      <th className="pb-2.5 pr-3">Score</th>
                      <th className="pb-2.5">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {leads.map((lead) => (
                      <tr
                        key={lead.id}
                        onClick={() => void selectLead(lead.id)}
                        className={`cursor-pointer hover:bg-slate-50 ${
                          selectedLead?.id === lead.id ? 'bg-primary/5' : ''
                        }`}
                      >
                        <td className="py-2.5 pr-3">
                          <div className="font-medium">{lead.name || `+${lead.phoneNumber}`}</div>
                          <div className="text-xs text-muted-foreground">+{lead.phoneNumber}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-xs">
                          <div>{lead.interest || '—'}</div>
                          <div className="text-muted-foreground">{lead.city || ''}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="outline">{lead.status}</Badge>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={SCORE_VARIANT[lead.score]}>{lead.score}</Badge>
                        </td>
                        <td className="py-2.5 text-xs text-muted-foreground">
                          {lead.lastMessageAt
                            ? new Date(lead.lastMessageAt).toLocaleDateString()
                            : new Date(lead.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {selectedLead && (
          <Card className="lg:col-span-5">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    {selectedLead.name || `+${selectedLead.phoneNumber}`}
                  </CardTitle>
                  <CardDescription>+{selectedLead.phoneNumber}</CardDescription>
                </div>
                <div className="flex items-center gap-1.5">
                  {selectedLead.conversationId && (
                    <Link href="/dashboard/inbox">
                      <Button variant="outline" size="sm">
                        <MessageSquare className="mr-1 h-3.5 w-3.5" />
                        Inbox
                      </Button>
                    </Link>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedLead(null)}
                  >
                    Close
                  </Button>
                </div>
              </div>
              {selectedLead.summary && (
                <p className="mt-2 rounded bg-slate-50 p-2 text-xs text-slate-700">
                  {selectedLead.summary}
                </p>
              )}
            </CardHeader>

            <CardContent className="space-y-4">
              <form onSubmit={handleSaveLead} className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Name</Label>
                    <Input
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">City</Label>
                    <Input
                      value={editForm.city}
                      onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Interest / Product</Label>
                  <Input
                    value={editForm.interest}
                    onChange={(e) => setEditForm({ ...editForm, interest: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Budget</Label>
                    <Input
                      value={editForm.budget}
                      onChange={(e) => setEditForm({ ...editForm, budget: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Quantity</Label>
                    <Input
                      value={editForm.quantity}
                      onChange={(e) => setEditForm({ ...editForm, quantity: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Preferred Time</Label>
                    <Input
                      value={editForm.preferredTime}
                      onChange={(e) => setEditForm({ ...editForm, preferredTime: e.target.value })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Status</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
                      value={editForm.status}
                      onChange={(e) =>
                        setEditForm({ ...editForm, status: e.target.value as LeadStatusType })
                      }
                    >
                      {LEAD_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Score</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
                      value={editForm.score}
                      onChange={(e) =>
                        setEditForm({ ...editForm, score: e.target.value as LeadScoreType })
                      }
                    >
                      {LEAD_SCORES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Owner Notes</Label>
                  <textarea
                    rows={2}
                    className="w-full rounded-md border border-input bg-card px-3 py-2 text-xs"
                    value={editForm.notes}
                    onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  />
                </div>

                <Button type="submit" size="sm" className="w-full" disabled={savingLead}>
                  {savingLead ? 'Saving...' : 'Save Lead Changes'}
                </Button>
              </form>

              {selectedLead.activities.length > 0 && (
                <div className="space-y-1.5 border-t pt-3">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Activity</p>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto text-xs">
                    {selectedLead.activities.map((a) => (
                      <div key={a.id} className="flex justify-between text-muted-foreground">
                        <span>
                          {a.type}
                          {a.userName ? ` (${a.userName})` : ''}
                        </span>
                        <span>{new Date(a.createdAt).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
