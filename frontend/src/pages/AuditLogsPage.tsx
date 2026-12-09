import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { Pagination } from '@/components/Pagination';
import { EmptyState, ErrorState, ForbiddenState, ListSkeleton } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { listAuditLogs } from '@/features/admin/api';
import { safeQuery, summarizeDetails } from '@/features/admin/auditFormat';
import { AUDIT_ACTIONS, type AuditOutcome } from '@/features/admin/types';
import { useMe } from '@/features/auth/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { formatDateTime } from '@/lib/format';

const PAGE_SIZE = 25;

const OUTCOME_VARIANT = {
  success: 'secondary',
  denied: 'destructive',
  failure: 'destructive',
} as const;

export function AuditLogsPage() {
  const me = useMe();
  const isAdmin = me.user.role === 'admin';
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState<AuditOutcome | ''>('');
  const logs = useAsync(
    (signal) => listAuditLogs({ page, limit: PAGE_SIZE, action, outcome }, signal),
    isAdmin ? `audit:${page}:${action}:${outcome}` : null,
  );

  return (
    <PageContainer>
      <PageHeader
        title="Audit logs"
        description={`Every question, search, document access and administrative change by team ${me.team.slug}. Questions are recorded as a hash and a length, never as text, and API keys are never recorded.`}
        actions={
          isAdmin ? (
            <Button variant="outline" onClick={logs.reload} disabled={logs.loading}>
              <RefreshCw className={logs.loading ? 'animate-spin' : undefined} />
              Refresh
            </Button>
          ) : undefined
        }
      />
      {!isAdmin ? (
        <ForbiddenState message="Only administrators can read the audit log." />
      ) : (
        <>
          <div className="grid max-w-xl gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="audit-action">API / tool</Label>
              <Select
                id="audit-action"
                value={action}
                onChange={(event) => {
                  setAction(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All</option>
                {AUDIT_ACTIONS.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="audit-outcome">Outcome</Label>
              <Select
                id="audit-outcome"
                value={outcome}
                onChange={(event) => {
                  setOutcome(event.target.value as AuditOutcome | '');
                  setPage(1);
                }}
              >
                <option value="">All</option>
                <option value="success">Success</option>
                <option value="denied">Denied</option>
                <option value="failure">Failure</option>
              </Select>
            </div>
          </div>

          {logs.error && <ErrorState message={logs.error} onRetry={logs.reload} />}
          {logs.loading && !logs.data && <ListSkeleton rows={6} />}
          {logs.data?.auditLogs.length === 0 && (
            <EmptyState
              title="No matching entries"
              description="Nothing has been recorded for this filter yet."
            />
          )}

          {logs.data && logs.data.auditLogs.length > 0 && (
            <div className="space-y-3">
              <Table aria-label="Audit log">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Time</TableHead>
                    <TableHead>Team</TableHead>
                    <TableHead>API / tool</TableHead>
                    <TableHead>Outcome</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Query</TableHead>
                    <TableHead>Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.data.auditLogs.map((entry) => {
                    const details = summarizeDetails(entry.metadata);
                    return (
                      <TableRow key={entry.id}>
                        <TableCell className="whitespace-nowrap">
                          {formatDateTime(entry.occurredAt)}
                        </TableCell>
                        <TableCell>{entry.teamSlug ?? '-'}</TableCell>
                        <TableCell>
                          <code className="text-xs">{entry.action}</code>
                        </TableCell>
                        <TableCell>
                          <Badge variant={OUTCOME_VARIANT[entry.outcome]}>{entry.outcome}</Badge>
                        </TableCell>
                        <TableCell className="text-xs">{entry.userEmail ?? '-'}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {safeQuery(entry.metadata) ?? '-'}
                        </TableCell>
                        <TableCell
                          className="text-muted-foreground max-w-64 truncate text-xs"
                          title={details || undefined}
                        >
                          {details || '-'}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <Pagination
                page={logs.data.pagination.page}
                totalPages={logs.data.pagination.totalPages}
                total={logs.data.pagination.total}
                onPageChange={setPage}
              />
            </div>
          )}
        </>
      )}
    </PageContainer>
  );
}
