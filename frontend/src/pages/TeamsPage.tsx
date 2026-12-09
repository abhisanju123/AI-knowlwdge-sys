import { Users } from 'lucide-react';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, ForbiddenState, ListSkeleton } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { listTeams } from '@/features/admin/api';
import { useMe } from '@/features/auth/useAuth';
import { useAsync } from '@/hooks/useAsync';

export function TeamsPage() {
  const me = useMe();
  const isAdmin = me.user.role === 'admin';
  const teams = useAsync(listTeams, isAdmin ? 'teams' : null);

  return (
    <PageContainer>
      <PageHeader
        title="Teams"
        description="Every document is owned by one team and readable only by the teams it is shared with. Admins manage only their own team's documents."
      />
      {!isAdmin ? (
        <ForbiddenState message="Only administrators can view the team directory." />
      ) : (
        <>
          {teams.error && <ErrorState message={teams.error} onRetry={teams.reload} />}
          {teams.loading && !teams.data && <ListSkeleton rows={3} />}
          {teams.data && (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Teams">
              {teams.data.map((team) => (
                <li key={team.id}>
                  <Card className="h-full">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        {team.name}
                        {team.isYourTeam && <Badge variant="secondary">Your team</Badge>}
                      </CardTitle>
                      <CardDescription>
                        <code>{team.slug}</code>
                        {team.description ? ` \u00b7 ${team.description}` : ''}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                      <span className="flex items-center gap-1.5">
                        <Users className="size-4" />
                        {team.memberCount} {team.memberCount === 1 ? 'member' : 'members'}
                      </span>
                      {team.ownedDocumentCount !== null && (
                        <span>
                          {team.ownedDocumentCount}{' '}
                          {team.ownedDocumentCount === 1 ? 'document' : 'documents'} owned
                        </span>
                      )}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </PageContainer>
  );
}
