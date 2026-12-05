'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api-client';

interface Plan {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  priceMonthlyCents: number;
  monthlyReplies: number;
  maxDocuments: number;
  maxNumbers: number;
  dailySendCapPerNumber: number;
}

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedSlug, setSavedSlug] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Plan[]>('/admin/plans').then(setPlans).catch(() => {});
  }, []);

  function updateField(id: string, field: keyof Plan, value: number) {
    setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: value } : p)));
  }

  async function savePlan(plan: Plan) {
    setSavingId(plan.id);
    setSavedSlug(null);
    try {
      await apiFetch(`/admin/plans/${plan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          priceMonthlyCents: plan.priceMonthlyCents,
          monthlyReplies: plan.monthlyReplies,
          maxDocuments: plan.maxDocuments,
          maxNumbers: plan.maxNumbers,
          dailySendCapPerNumber: plan.dailySendCapPerNumber,
        }),
      });
      setSavedSlug(plan.slug);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Plans & Limits</h1>
        <p className="text-sm text-muted-foreground">
          Configure Starter, Business, and Pro default reply, document, and number quotas.
        </p>
      </div>

      {savedSlug && (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-4 py-2 text-sm text-primary">
          Updated plan &ldquo;{savedSlug}&rdquo;.
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {plans.map((plan) => (
          <Card key={plan.id}>
            <CardHeader>
              <CardTitle>{plan.name}</CardTitle>
              <CardDescription>{plan.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label>Monthly Replies Limit</Label>
                <Input
                  type="number"
                  value={plan.monthlyReplies}
                  onChange={(e) => updateField(plan.id, 'monthlyReplies', Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Max Documents</Label>
                <Input
                  type="number"
                  value={plan.maxDocuments}
                  onChange={(e) => updateField(plan.id, 'maxDocuments', Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Max WhatsApp Numbers</Label>
                <Input
                  type="number"
                  value={plan.maxNumbers}
                  onChange={(e) => updateField(plan.id, 'maxNumbers', Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Daily Anti-Ban Send Cap / Number</Label>
                <Input
                  type="number"
                  value={plan.dailySendCapPerNumber}
                  onChange={(e) =>
                    updateField(plan.id, 'dailySendCapPerNumber', Number(e.target.value))
                  }
                />
              </div>
              <Button
                className="w-full"
                disabled={savingId === plan.id}
                onClick={() => void savePlan(plan)}
              >
                {savingId === plan.id ? 'Saving...' : 'Save Plan'}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
