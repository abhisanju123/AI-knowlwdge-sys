import { Bot, Database, RefreshCw, ServerCrash } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { CheckStatus } from '../types';
import { useReadiness } from '../useReadiness';

function StatusBadge({ status }: { status: CheckStatus }) {
  return (
    <Badge variant={status === 'up' ? 'secondary' : 'destructive'}>
      {status === 'up' ? 'Operational' : 'Unavailable'}
    </Badge>
  );
}

/** Infrastructure connectivity overview. Setup-phase scaffolding, no business logic. */
export function SystemStatus() {
  const { data, error, loading, refresh } = useReadiness();

  return (
    <section aria-labelledby="system-status-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h2 id="system-status-heading" className="text-lg font-semibold">
          System status
        </h2>
        <Button variant="outline" size="sm" onClick={refresh} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : undefined} />
          Refresh
        </Button>
      </div>

      {error && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ServerCrash className="size-4" />
              Backend unreachable
            </CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
        </Card>
      )}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="size-4" />
                PostgreSQL
              </CardTitle>
              <CardDescription>
                pgvector extension:{' '}
                {data.checks.database.pgvectorInstalled === null
                  ? 'unknown'
                  : data.checks.database.pgvectorInstalled
                    ? 'installed'
                    : 'missing'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <StatusBadge status={data.checks.database.status} />
              <span className="text-muted-foreground text-xs">
                {data.checks.database.latencyMs === null
                  ? '-'
                  : `${data.checks.database.latencyMs} ms`}
              </span>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot className="size-4" />
                Ollama
              </CardTitle>
              <CardDescription>
                Chat: {data.checks.ollama.chatModel?.name ?? '-'}
                {data.checks.ollama.chatModel && !data.checks.ollama.chatModel.installed
                  ? ' (not installed)'
                  : ''}
                {' | '}
                Embedding: {data.checks.ollama.embeddingModel?.name ?? '-'}
                {data.checks.ollama.embeddingModel && !data.checks.ollama.embeddingModel.installed
                  ? ' (not installed)'
                  : ''}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <StatusBadge status={data.checks.ollama.status} />
              <span className="text-muted-foreground text-xs">
                {data.checks.ollama.latencyMs === null ? '-' : `${data.checks.ollama.latencyMs} ms`}
              </span>
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  );
}
