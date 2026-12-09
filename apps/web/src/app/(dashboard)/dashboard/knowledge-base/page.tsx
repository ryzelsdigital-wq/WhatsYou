'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type {
  AiSettingsDto,
  DocumentDto,
  TestBotResponseDto,
  UnansweredQuestionDto,
} from '@replymate/shared';
import {
  Bot,
  FileText,
  Globe,
  HelpCircle,
  Loader2,
  RefreshCw,
  Download,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, apiDownload, apiFetch } from '@/lib/api-client';
import { humanize } from '@/lib/labels';

const DOC_STATUS_BADGE: Record<
  DocumentDto['status'],
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'warning' }
> = {
  READY: { label: 'Ready', variant: 'default' },
  PROCESSING: { label: 'Processing', variant: 'warning' },
  PENDING: { label: 'Pending', variant: 'secondary' },
  FAILED: { label: 'Failed', variant: 'destructive' },
};

export default function KnowledgeBasePage() {
  const [docs, setDocs] = useState<DocumentDto[]>([]);
  const [unanswered, setUnanswered] = useState<UnansweredQuestionDto[]>([]);
  const [aiSettings, setAiSettings] = useState<AiSettingsDto | null>(null);
  const [promptAgentName, setPromptAgentName] = useState('');
  const [promptText, setPromptText] = useState('');
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sourceTab, setSourceTab] = useState<'file' | 'url' | 'prompt'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [fileTitle, setFileTitle] = useState('');
  const [uploading, setUploading] = useState(false);

  const [urlInput, setUrlInput] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [crawlSitemap, setCrawlSitemap] = useState(true);
  const [maxPages, setMaxPages] = useState(30);

  const [botQuestion, setBotQuestion] = useState('');
  const [botLoading, setBotLoading] = useState(false);
  const [botResult, setBotResult] = useState<TestBotResponseDto | null>(null);
  const [botError, setBotError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [docList, unansweredList, ai] = await Promise.all([
        apiFetch<DocumentDto[]>('/knowledge-base/documents'),
        apiFetch<UnansweredQuestionDto[]>('/knowledge-base/unanswered'),
        apiFetch<AiSettingsDto>('/knowledge-base/ai-settings').catch(() => null),
      ]);
      setDocs(docList);
      setUnanswered(unansweredList);
      setAiSettings(ai);
      if (ai) {
        setPromptAgentName((prev) => prev || ai.agentName);
        setPromptText((prev) => (prev === '' ? ai.customInstructions ?? '' : prev));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load knowledge base.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll while any document is still PENDING or PROCESSING
  useEffect(() => {
    const hasActive = docs.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING');
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadAll();
    }, 3000);
    return () => clearInterval(timer);
  }, [docs, loadAll]);

  async function handleFileUpload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (fileTitle.trim()) {
        formData.append('title', fileTitle.trim());
      }
      await apiFetch('/knowledge-base/documents/upload', {
        method: 'POST',
        body: formData,
      });
      setFile(null);
      setFileTitle('');
      setNotice('Document uploaded and queued for indexing.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleUrlSubmit(e: FormEvent) {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      await apiFetch('/knowledge-base/documents/url', {
        method: 'POST',
        body: JSON.stringify({
          url: urlInput.trim(),
          title: urlTitle.trim() || undefined,
          crawlSitemap,
          maxPages,
        }),
      });
      setUrlInput('');
      setUrlTitle('');
      setNotice('Website source queued for crawling and indexing.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'URL ingestion failed.');
    } finally {
      setUploading(false);
    }
  }

  const [downloading, setDownloading] = useState<string | null>(null);
  async function handleDownload(id: string, name: string) {
    setDownloading(id);
    try {
      await apiDownload(`/knowledge-base/documents/${id}/download`, name);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not download the file.');
    } finally {
      setDownloading(null);
    }
  }

  async function handleReindex(id: string) {
    setError(null);
    await apiFetch(`/knowledge-base/documents/${id}/reindex`, { method: 'POST' });
    await loadAll();
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this document and all its vector embeddings?')) return;
    setError(null);
    await apiFetch(`/knowledge-base/documents/${id}`, { method: 'DELETE' });
    await loadAll();
  }

  async function runTestBot(questionToAsk: string) {
    if (!questionToAsk.trim()) return;
    setBotError(null);
    setBotLoading(true);
    try {
      const res = await apiFetch<TestBotResponseDto>('/knowledge-base/test-bot', {
        method: 'POST',
        body: JSON.stringify({ question: questionToAsk.trim() }),
      });
      setBotResult(res);
      await loadAll();
    } catch (err) {
      setBotError(err instanceof ApiError ? err.message : 'Test bot failed.');
    } finally {
      setBotLoading(false);
    }
  }

  async function handleTestBotSubmit(e: FormEvent) {
    e.preventDefault();
    await runTestBot(botQuestion);
  }

  async function handleMarkUnanswered(id: string, status: 'RESOLVED' | 'IGNORED') {
    await apiFetch(`/knowledge-base/unanswered/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadAll();
  }

  async function handleSavePrompt(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingPrompt(true);
    try {
      const updated = await apiFetch<AiSettingsDto>('/knowledge-base/ai-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...(promptAgentName.trim() ? { agentName: promptAgentName.trim() } : {}),
          customInstructions: promptText.trim() || null,
        }),
      });
      setAiSettings(updated);
      setPromptAgentName(updated.agentName);
      setPromptText(updated.customInstructions ?? '');
      setNotice('Assistant prompt saved! Both Test Your Bot and live WhatsApp now follow these instructions.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save prompt.');
    } finally {
      setSavingPrompt(false);
    }
  }

  const allFaqs = docs.flatMap((d) => d.faqs).slice(0, 6);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="large-title">Knowledge</h1>
          <p className="text-sm text-muted-foreground">
            Upload files or crawl website URLs. Your AI agent answers strictly using these sources.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {error && (
        <div className="rounded-xl bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {aiSettings && !aiSettings.hasApiKey && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-warning/12 px-4 py-3 text-sm text-[hsl(30_100%_32%)] dark:text-warning">
          <span>
            No personal AI API key saved yet. Add your OpenAI or Gemini API key so documents can be indexed and Test Bot can reply.
          </span>
          <Link href="/dashboard/agent-settings">
            <Button size="sm" variant="outline">
              Add API Key
            </Button>
          </Link>
        </div>
      )}
      {notice && (
        <div className="rounded-xl bg-primary/10 px-4 py-2 text-sm text-primary">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Add Knowledge Source</CardTitle>
                  <CardDescription>
                    Upload a PDF/file, crawl a website, or optionally paste a custom Assistant Prompt.
                  </CardDescription>
                </div>
                <div className="inline-flex rounded-md border p-0.5">
                  <button
                    type="button"
                    className={`rounded px-3 py-1 text-xs font-medium ${sourceTab === 'file' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                      }`}
                    onClick={() => setSourceTab('file')}
                  >
                    <Upload className="mr-1 inline h-3.5 w-3.5" />
                    File
                  </button>
                  <button
                    type="button"
                    className={`rounded px-3 py-1 text-xs font-medium ${sourceTab === 'url' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                      }`}
                    onClick={() => setSourceTab('url')}
                  >
                    <Globe className="mr-1 inline h-3.5 w-3.5" />
                    Website
                  </button>
                  <button
                    type="button"
                    className={`rounded px-3 py-1 text-xs font-medium ${sourceTab === 'prompt' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                      }`}
                    onClick={() => setSourceTab('prompt')}
                  >
                    <Bot className="mr-1 inline h-3.5 w-3.5" />
                    Prompt
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {sourceTab === 'file' ? (
                <form onSubmit={handleFileUpload} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Title (optional)</Label>
                    <Input
                      placeholder="e.g. Price List 2026"
                      value={fileTitle}
                      onChange={(e) => setFileTitle(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Document File</Label>
                    <Input
                      type="file"
                      accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    />
                  </div>
                  <Button type="submit" disabled={!file || uploading}>
                    {uploading ? 'Uploading...' : 'Upload & Index'}
                  </Button>
                </form>
              ) : sourceTab === 'url' ? (
                <form onSubmit={handleUrlSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Website or Sitemap URL</Label>
                    <Input
                      type="url"
                      required
                      placeholder="https://yourbusiness.com/pricing"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Title (optional)</Label>
                      <Input
                        placeholder="Website Docs"
                        value={urlTitle}
                        onChange={(e) => setUrlTitle(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Max Pages (1–50)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={50}
                        disabled={!crawlSitemap}
                        value={maxPages}
                        onChange={(e) => setMaxPages(Number(e.target.value))}
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={crawlSitemap}
                      onChange={(e) => setCrawlSitemap(e.target.checked)}
                    />
                    Read the whole website (follows its pages, up to the max). Turn off to read only this page.
                  </label>
                  <Button type="submit" disabled={uploading || !urlInput.trim()}>
                    {uploading ? 'Queueing...' : 'Crawl & Index'}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleSavePrompt} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      Paste your custom assistant prompt here (optional). After saving, both Ask Your Assistant and WhatsApp follow it using your API key.
                    </span>
                    {aiSettings && (
                      <Badge variant={aiSettings.hasApiKey ? 'default' : 'warning'}>
                        {aiSettings.hasApiKey
                          ? `${aiSettings.provider} Connected (••••${aiSettings.apiKeyLast4})`
                          : `${aiSettings.provider} — No API Key`}
                      </Badge>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Assistant Name</Label>
                    <Input
                      placeholder="e.g. Ayesha, Support Desk, Booking Assistant"
                      value={promptAgentName}
                      onChange={(e) => setPromptAgentName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Paste Prompt / Assistant Instructions</Label>
                    <textarea
                      rows={6}
                      className="flex w-full rounded-md field px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      placeholder="Paste your prompt here... e.g. You are our official assistant. Act politely, answer from uploaded PDFs or these rules, and help customers book appointments."
                      value={promptText}
                      onChange={(e) => setPromptText(e.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={savingPrompt}>
                    {savingPrompt ? 'Saving Prompt...' : 'Save Prompt'}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Indexed Documents ({docs.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading documents...</p>
              ) : docs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No documents uploaded yet. Upload a price list, catalog, or FAQ file above.
                </p>
              ) : (
                <div className="space-y-3">
                  {docs.map((doc) => {
                    const badge = DOC_STATUS_BADGE[doc.status];
                    return (
                      <div key={doc.id} className="rounded-lg border p-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
                            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-words font-medium">{doc.title}</span>
                                <Badge variant={badge.variant}>{badge.label}</Badge>
                                <Badge variant="outline">{doc.sourceType}</Badge>
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {doc.chunkCount} chunks
                                {(doc.sourceType !== 'FILE' || doc.pagesCrawled > 1) &&
                                  ` • ${doc.pagesCrawled} ${doc.pagesCrawled === 1 ? 'page' : 'pages'}`}
                              </p>
                              {doc.sourceUrl && (
                                <a
                                  href={doc.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={doc.sourceUrl}
                                  className="mt-0.5 block truncate text-xs text-muted-foreground hover:text-foreground hover:underline"
                                >
                                  {displayUrl(doc.sourceUrl)}
                                </a>
                              )}
                              {doc.errorMessage && (
                                <p className="mt-1 break-words text-xs text-destructive">{doc.errorMessage}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {doc.sourceType === 'FILE' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Download ${doc.title}`}
                                title="Download the original file"
                                disabled={downloading === doc.id}
                                onClick={() => void handleDownload(doc.id, doc.fileName || doc.title)}
                              >
                                {downloading === doc.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Download className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleReindex(doc.id)}
                            >
                              <RefreshCw className="mr-1 h-3 w-3" />
                              Re-index
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => void handleDelete(doc.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <HelpCircle className="h-4 w-4" />
                Unanswered Questions ({unanswered.filter((u) => u.status === 'OPEN').length} open)
              </CardTitle>
              <CardDescription>
                Questions with low retrieval scores or handoffs — add missing details to your documents.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {unanswered.length === 0 ? (
                <p className="text-sm text-muted-foreground">No unanswered questions logged yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {unanswered.slice(0, 15).map((q) => (
                    <div
                      key={q.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">{q.questionText}</p>
                        <p className="text-xs text-muted-foreground">
                          {humanize(q.source)}, {humanize(q.reason).toLowerCase()}
                          {q.topSimilarityScore !== null
                            ? ` • top score ${q.topSimilarityScore.toFixed(2)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant={q.status === 'OPEN' ? 'warning' : 'secondary'}>
                          {humanize(q.status)}
                        </Badge>
                        {q.status === 'OPEN' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleMarkUnanswered(q.id, 'RESOLVED')}
                          >
                            Resolve
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card className="sticky top-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-primary" />
                Ask Your Assistant (Test Bot)
              </CardTitle>
              <CardDescription>
                Ask directly here — uses your saved Assistant Prompt, PDF documents, and connected API key just like live WhatsApp.
              </CardDescription>
              {aiSettings && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Badge variant={aiSettings.customInstructions ? 'default' : 'outline'}>
                    {aiSettings.customInstructions ? 'Custom Prompt Active' : 'Default Prompt'}
                  </Badge>
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() => setSourceTab('prompt')}
                  >
                    {aiSettings.customInstructions ? 'Edit Prompt' : '+ Paste Prompt'}
                  </button>
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {allFaqs.length > 0 && (
                <div className="space-y-1.5">
                  <Label className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Sparkles className="h-3 w-3" />
                    Auto-generated FAQ suggestions
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {allFaqs.map((faq) => (
                      <button
                        key={faq.id}
                        type="button"
                        className="rounded-md border bg-fill/8 px-2 py-1 text-left text-xs hover:bg-fill/12"
                        onClick={() => {
                          setBotQuestion(faq.question);
                          void runTestBot(faq.question);
                        }}
                      >
                        {faq.question}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleTestBotSubmit} className="flex gap-2">
                <Input
                  placeholder="Ask in English, Urdu, or Roman Urdu..."
                  value={botQuestion}
                  onChange={(e) => setBotQuestion(e.target.value)}
                />
                <Button type="submit" disabled={botLoading || !botQuestion.trim()}>
                  {botLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              </form>

              {botError && (
                <div className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {botError}
                </div>
              )}

              {botResult && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    {botResult.messages.map((msg, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg bg-success/12 p-3 text-sm text-foreground shadow-sm"
                      >
                        {msg}
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2 text-xs">
                      <Badge variant={botResult.handoff ? 'warning' : 'default'}>
                        {botResult.handoff ? 'Handoff: Yes' : 'Grounded Reply'}
                      </Badge>
                      <Badge variant="outline">
                        Confidence: {Math.round(botResult.confidence * 100)}%
                      </Badge>
                    </div>
                  </div>

                  <div className="space-y-2 border-t pt-3">
                    <p className="text-[0.8125rem] font-medium text-muted-foreground">
                      Sources Used ({botResult.sources.length})
                    </p>
                    {botResult.sources.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {botResult.handoff
                          ? 'No chunks met the similarity threshold; logged under Unanswered Questions.'
                          : 'Answered directly using your saved Assistant Prompt & Persona.'}
                      </p>
                    ) : (
                      botResult.sources.map((src) => (
                        <div key={src.chunkId} className="rounded-md border bg-fill/8 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2 font-medium">
                            <span className="truncate">{src.sourceName}</span>
                            <span className="font-mono text-[11px] text-primary">
                              {src.combinedScore.toFixed(3)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {src.page ? `Page ${src.page} • ` : ''}
                            {src.heading ? `${src.heading} • ` : ''}
                            vec {src.vectorScore.toFixed(2)} / fts {src.textScore.toFixed(2)}
                          </div>
                          <p className="mt-1 line-clamp-3 text-muted-foreground">{src.excerpt}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Short readable form of a source link: host and path, without tracking parameters. */
function displayUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return u.host.replace(/^www\./, '') + path;
  } catch {
    return url;
  }
}
