'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { AiSettingsDto, AuthUserDto, NotificationDto, WhatsAppSessionDto } from '@replymate/shared';
import { ArrowRight, Bell, BookOpen, Bot, Check, CheckCircle2, MessageCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';

export default function DashboardOverviewPage() {
  const [me, setMe] = useState<AuthUserDto | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettingsDto | null>(null);
  const [waSession, setWaSession] = useState<WhatsAppSessionDto | null>(null);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);

  useEffect(() => {
    Promise.all([
      apiFetch<AuthUserDto>('/auth/me'),
      apiFetch<NotificationDto[]>('/tenant/notifications'),
      apiFetch<AiSettingsDto>('/knowledge-base/ai-settings').catch(() => null),
      apiFetch<WhatsAppSessionDto>('/whatsapp/session').catch(() => null),
    ])
      .then(([user, notifs, ai, wa]) => {
        setMe(user);
        setNotifications(notifs);
        setAiSettings(ai);
        setWaSession(wa);
      })
      .catch(() => {});
  }, []);

  async function markRead(id: string) {
    await apiFetch(`/tenant/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
    );
  }

  if (!me?.tenant) {
    return <p className="text-sm text-muted-foreground">Loading overview...</p>;
  }

  const { limits, usage, plan } = me.tenant;
  const hasKeyConfigured = Boolean(aiSettings?.hasApiKey);
  const waConnected = waSession?.status === 'CONNECTED';
  const hasDocs = usage.documentsCount > 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Workspace Overview</h1>
          <p className="text-sm text-muted-foreground">
            Set up your AI API key, connect WhatsApp, and upload your knowledge base for {me.tenant.businessName}.
          </p>
        </div>
        <Badge>{plan.name} Plan</Badge>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Your App Setup Checklist</CardTitle>
          <CardDescription>
            Complete these 3 steps to activate your AI customer agent on WhatsApp.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <Link
            href="/dashboard/agent-settings"
            className="flex flex-col justify-between rounded-lg border bg-white p-4 transition hover:border-primary"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Bot className="h-4 w-4 text-primary" />
                1. Add AI API Key
              </div>
              {hasKeyConfigured ? (
                <CheckCircle2 className="h-4 w-4 text-primary" />
              ) : (
                <Badge variant="warning">Required</Badge>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {hasKeyConfigured
                ? `${aiSettings?.provider} key saved (••••${aiSettings?.apiKeyLast4})`
                : 'Paste your OpenAI or Gemini API key to enable AI replies & indexing.'}
            </p>
            <span className="mt-3 inline-flex items-center text-xs font-medium text-primary">
              {hasKeyConfigured ? 'Manage AI Settings' : 'Configure API Key'}
              <ArrowRight className="ml-1 h-3 w-3" />
            </span>
          </Link>

          <Link
            href="/dashboard/whatsapp"
            className="flex flex-col justify-between rounded-lg border bg-white p-4 transition hover:border-primary"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <MessageCircle className="h-4 w-4 text-primary" />
                2. Connect WhatsApp
              </div>
              {waConnected ? (
                <CheckCircle2 className="h-4 w-4 text-primary" />
              ) : (
                <Badge variant="secondary">Pending</Badge>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {waConnected
                ? `Connected (+${waSession?.phoneNumber ?? 'Active'})`
                : 'Scan the QR code to connect your WhatsApp number.'}
            </p>
            <span className="mt-3 inline-flex items-center text-xs font-medium text-primary">
              {waConnected ? 'View Connection' : 'Connect WhatsApp'}
              <ArrowRight className="ml-1 h-3 w-3" />
            </span>
          </Link>

          <Link
            href="/dashboard/knowledge-base"
            className="flex flex-col justify-between rounded-lg border bg-white p-4 transition hover:border-primary"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <BookOpen className="h-4 w-4 text-primary" />
                3. Knowledge Base
              </div>
              {hasDocs ? (
                <CheckCircle2 className="h-4 w-4 text-primary" />
              ) : (
                <Badge variant="secondary">Recommended</Badge>
              )}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {hasDocs
                ? `${usage.documentsCount} source(s) uploaded for your AI agent.`
                : 'Upload PDF, DOCX, CSV, or website URLs your AI answers from.'}
            </p>
            <span className="mt-3 inline-flex items-center text-xs font-medium text-primary">
              {hasDocs ? 'Manage Knowledge' : 'Upload Knowledge'}
              <ArrowRight className="ml-1 h-3 w-3" />
            </span>
          </Link>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Monthly AI Replies ({usage.periodKey})</CardDescription>
            <CardTitle className="text-2xl">
              {usage.aiRepliesUsed} / {limits.monthlyReplies}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Knowledge Documents</CardDescription>
            <CardTitle className="text-2xl">
              {usage.documentsCount} / {limits.maxDocuments}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>WhatsApp Numbers</CardDescription>
            <CardTitle className="text-2xl">
              {usage.numbersCount} / {limits.maxNumbers}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4" />
            Notifications
          </CardTitle>
        </CardHeader>
        <CardContent>
          {notifications.length === 0 ? (
            <p className="text-sm text-muted-foreground">No notifications yet.</p>
          ) : (
            <div className="space-y-3">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className="flex items-start justify-between gap-4 rounded-md border p-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{n.title}</span>
                      {!n.isRead && <Badge variant="warning">New</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{n.body}</p>
                  </div>
                  {!n.isRead && (
                    <Button variant="ghost" size="sm" onClick={() => void markRead(n.id)}>
                      <Check className="mr-1 h-3.5 w-3.5" />
                      Mark read
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
