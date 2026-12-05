import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export function DashboardPlaceholder({
  title,
  phaseLabel,
  description,
}: {
  title: string;
  phaseLabel: string;
  description: string;
}) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <Badge variant="secondary">{phaseLabel}</Badge>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            This module shell is wired into the tenant-scoped dashboard and ready for implementation in{' '}
            <span className="font-medium text-foreground">{phaseLabel}</span>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
