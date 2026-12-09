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
  priceYearlyCents: number;
  paddlePriceIdMonthly: string | null;
  paddlePriceIdYearly: string | null;
  isSignupDefault: boolean;
}

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedSlug, setSavedSlug] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Plan[]>('/admin/plans').then(setPlans).catch(() => {});
  }, []);

  function updateField(id: string, field: keyof Plan, value: number | string | boolean | null) {
    setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: value } : p)));
  }

  async function savePlan(plan: Plan) {
    setSavingId(plan.id);
    setSavedSlug(null);
    setError(null);
    try {
      await apiFetch(`/admin/plans/${plan.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          priceMonthlyCents: plan.priceMonthlyCents,
          monthlyReplies: plan.monthlyReplies,
          maxDocuments: plan.maxDocuments,
          maxNumbers: plan.maxNumbers,
          dailySendCapPerNumber: plan.dailySendCapPerNumber,
          priceYearlyCents: plan.priceYearlyCents,
          paddlePriceIdMonthly: plan.paddlePriceIdMonthly?.trim() || null,
          paddlePriceIdYearly: plan.paddlePriceIdYearly?.trim() || null,
          isSignupDefault: plan.isSignupDefault,
        }),
      });
      setSavedSlug(plan.slug);
      if (plan.isSignupDefault) {
        setPlans((prev) => prev.map((p) => (p.id === plan.id ? p : { ...p, isSignupDefault: false })));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the plan.');
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="large-title">Plans</h1>
        <p className="text-sm text-muted-foreground">
          Set prices, online checkout (Paddle) and the reply, document and number limits for each plan.
        </p>
      </div>

      {error && <div className="rounded-xl bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>}

      {savedSlug && (
        <div className="rounded-xl bg-primary/10 px-4 py-2 text-sm text-primary">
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
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>Price / month (USD)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={plan.priceMonthlyCents / 100}
                    onChange={(e) => updateField(plan.id, 'priceMonthlyCents', Math.round(Number(e.target.value) * 100))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Price / year (USD)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={plan.priceYearlyCents / 100}
                    onChange={(e) => updateField(plan.id, 'priceYearlyCents', Math.round(Number(e.target.value) * 100))}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Paddle price id, monthly</Label>
                <Input
                  placeholder="pri_..."
                  value={plan.paddlePriceIdMonthly ?? ''}
                  onChange={(e) => updateField(plan.id, 'paddlePriceIdMonthly', e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Paddle price id, yearly</Label>
                <Input
                  placeholder="pri_..."
                  value={plan.paddlePriceIdYearly ?? ''}
                  onChange={(e) => updateField(plan.id, 'paddlePriceIdYearly', e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                  checked={plan.isSignupDefault}
                  onChange={(e) => updateField(plan.id, 'isSignupDefault', e.target.checked)}
                />
                New sign-ups start their trial on this plan
              </label>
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
                <Label>Daily messages per number</Label>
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
