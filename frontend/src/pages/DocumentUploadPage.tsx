import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, ForbiddenState, ListSkeleton } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import { listTeams } from '@/features/admin/api';
import { useMe } from '@/features/auth/useAuth';
import { UploadDocumentForm } from '@/features/documents/components/UploadDocumentForm';
import { useAsync } from '@/hooks/useAsync';

export function DocumentUploadPage() {
  const me = useMe();
  const isAdmin = me.user.role === 'admin';
  const teams = useAsync(listTeams, isAdmin ? 'teams' : null);

  return (
    <PageContainer>
      <PageHeader
        title="Upload document"
        description="The document is owned by your team. It is read, split into sections and indexed so questions can cite it."
        actions={
          <Link to="/documents" className={buttonVariants({ variant: 'outline' })}>
            <ArrowLeft />
            Documents
          </Link>
        }
      />
      {!isAdmin ? (
        <ForbiddenState message="Only administrators can upload documents." />
      ) : teams.error ? (
        <ErrorState message={teams.error} onRetry={teams.reload} />
      ) : !teams.data ? (
        <ListSkeleton rows={3} />
      ) : (
        <UploadDocumentForm otherTeams={teams.data.filter((team) => !team.isYourTeam)} />
      )}
    </PageContainer>
  );
}
