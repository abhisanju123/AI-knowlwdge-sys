import { KeyRound, UserCheck, UserX } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, ForbiddenState, ListSkeleton } from '@/components/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { listUsers, revokeApiKey, setUserActive } from '@/features/admin/api';
import type { TeamApiKey, TeamUser } from '@/features/admin/types';
import { useMe } from '@/features/auth/useAuth';
import { useAsync } from '@/hooks/useAsync';
import { errorMessage } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';

function keyState(key: TeamApiKey): { label: string; variant: 'secondary' | 'destructive' | 'outline' } {
  if (key.revokedAt) return { label: 'Revoked', variant: 'destructive' };
  if (key.expiresAt && new Date(key.expiresAt) <= new Date()) {
    return { label: 'Expired', variant: 'outline' };
  }
  return { label: 'Active', variant: 'secondary' };
}

export function UsersPage() {
  const me = useMe();
  const isAdmin = me.user.role === 'admin';
  const users = useAsync(listUsers, isAdmin ? 'users' : null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [keyToRevoke, setKeyToRevoke] = useState<{ key: TeamApiKey; user: TeamUser } | null>(null);

  async function toggle(user: TeamUser) {
    setBusyUser(user.id);
    setActionError(null);
    try {
      await setUserActive(user.id, !user.isActive);
      users.reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyUser(null);
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title="Users"
        description={`Members of your team (${me.team.slug}). Deactivating a user stops all of their API keys at once.`}
      />
      {!isAdmin ? (
        <ForbiddenState message="Only administrators can manage users." />
      ) : (
        <>
          <Alert variant="info">
            <AlertDescription>
              API keys are issued by a server administrator with{' '}
              <code className="bg-muted rounded px-1">npm run apikey:create</code> and are shown
              only once. This page never shows a key, only its prefix and status.
            </AlertDescription>
          </Alert>

          {actionError && <ErrorState title="Action failed" message={actionError} />}
          {users.error && <ErrorState message={users.error} onRetry={users.reload} />}
          {users.loading && !users.data && <ListSkeleton />}
          {users.data?.length === 0 && <EmptyState title="No users in this team" />}

          {users.data && users.data.length > 0 && (
            <Table aria-label="Users">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>API keys</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.data.map((user) => {
                  const isSelf = user.id === me.user.id;
                  const active = user.apiKeys.filter((key) => keyState(key).label === 'Active');
                  return (
                    <TableRow key={user.id} className="align-top">
                      <TableCell>
                        <p className="font-medium">
                          {user.displayName}
                          {isSelf && (
                            <Badge variant="secondary" className="ml-1.5">
                              You
                            </Badge>
                          )}
                        </p>
                        <p className="text-muted-foreground text-xs">{user.email}</p>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.role === 'admin' ? 'default' : 'outline'}>
                          {user.role}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={user.isActive ? 'secondary' : 'destructive'}>
                          {user.isActive ? 'Active' : 'Deactivated'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <details>
                          <summary className="flex cursor-pointer items-center gap-1.5 text-sm">
                            <KeyRound className="size-3.5" />
                            {active.length} active of {user.apiKeys.length}
                          </summary>
                          <ul className="mt-2 space-y-2">
                            {user.apiKeys.length === 0 && (
                              <li className="text-muted-foreground text-xs">No keys.</li>
                            )}
                            {user.apiKeys.map((key) => {
                              const state = keyState(key);
                              return (
                                <li key={key.id} className="flex flex-wrap items-center gap-2 text-xs">
                                  <code>{key.keyPrefix}&hellip;</code>
                                  <span>{key.name}</span>
                                  <Badge variant={state.variant}>{state.label}</Badge>
                                  <span className="text-muted-foreground">
                                    last used {formatDateTime(key.lastUsedAt)}
                                  </span>
                                  {state.label === 'Active' && (
                                    <Button
                                      variant="destructive"
                                      size="xs"
                                      aria-label={`Revoke key ${key.keyPrefix}`}
                                      onClick={() => setKeyToRevoke({ key, user })}
                                    >
                                      Revoke
                                    </Button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isSelf || busyUser === user.id}
                          title={isSelf ? 'You cannot change your own account' : undefined}
                          onClick={() => void toggle(user)}
                        >
                          {user.isActive ? <UserX /> : <UserCheck />}
                          {user.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}

      <ConfirmDialog
        open={keyToRevoke !== null}
        onOpenChange={(open) => !open && setKeyToRevoke(null)}
        title="Revoke this API key?"
        description={`The key ${keyToRevoke?.key.keyPrefix ?? ''}\u2026 of ${keyToRevoke?.user.email ?? ''} stops working immediately. This cannot be undone.`}
        confirmLabel="Revoke key"
        onConfirm={async () => {
          if (!keyToRevoke) return;
          await revokeApiKey(keyToRevoke.key.id);
          users.reload();
        }}
      />
    </PageContainer>
  );
}
