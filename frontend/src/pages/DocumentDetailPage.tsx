import { ArrowLeft, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/states';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { listTeams } from '@/features/admin/api';
import { useMe } from '@/features/auth/useAuth';
import {
  deleteDocument,
  getDocument,
  getManagedDocument,
  getSections,
  listVersions,
} from '@/features/documents/api';
import { EditDocumentForm } from '@/features/documents/components/EditDocumentForm';
import { NewVersionForm } from '@/features/documents/components/NewVersionForm';
import {
  SectionDialog,
  type SectionTarget,
} from '@/features/documents/components/SectionDialog';
import { StatusBadge, VisibilityBadge } from '@/features/documents/components/StatusBadges';
import { VersionHistory } from '@/features/documents/components/VersionHistory';
import { useAsync } from '@/hooks/useAsync';
import { formatDate, formatDateTime, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

export function DocumentDetailPage() {
  const { documentId = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const [section, setSection] = useState<SectionTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const document = useAsync((signal) => getDocument(documentId, signal), `doc:${documentId}`);
  const sections = useAsync((signal) => getSections(documentId, signal), `sections:${documentId}`);

  // Only admins of the owner team may manage a document; the server enforces it as well.
  const canManage =
    me.user.role === 'admin' && !!document.data && document.data.ownerTeam === me.team.slug;
  const managed = useAsync(
    (signal) => getManagedDocument(documentId, signal),
    canManage ? `managed:${documentId}` : null,
  );
  const versions = useAsync(
    (signal) => listVersions(documentId, signal),
    canManage ? `versions:${documentId}` : null,
  );
  const teams = useAsync(listTeams, canManage ? 'teams' : null);

  function reloadAll() {
    document.reload();
    sections.reload();
    managed.reload();
    versions.reload();
  }

  const back = (
    <Link to="/documents" className={buttonVariants({ variant: 'outline' })}>
      <ArrowLeft />
      Documents
    </Link>
  );

  if (document.error) {
    return (
      <PageContainer>
        <PageHeader title="Document" actions={back} />
        <ErrorState
          title="Document unavailable"
          message={document.error}
          onRetry={document.reload}
        />
      </PageContainer>
    );
  }
  if (!document.data) {
    return (
      <PageContainer>
        <PageHeader title="Document" actions={back} />
        <ListSkeleton rows={4} />
      </PageContainer>
    );
  }

  const doc = document.data;
  const otherTeams = (teams.data ?? []).filter((team) => !team.isYourTeam);

  return (
    <PageContainer>
      <PageHeader
        title={doc.title}
        description={doc.slug}
        actions={
          <>
            {back}
            {canManage && (
              <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 />
                Delete
              </Button>
            )}
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Detail label="Status">
              <StatusBadge status={doc.status} />
            </Detail>
            <Detail label="Access">
              <VisibilityBadge visibility={doc.visibility} />
            </Detail>
            <Detail label="Category">{humanize(doc.category)}</Detail>
            <Detail label="Owner team">{doc.ownerTeam ?? '-'}</Detail>
            <Detail label="Current version">
              {doc.currentVersion ? `v${doc.currentVersion}` : '-'}
            </Detail>
            <Detail label="Effective date">{formatDate(doc.effectiveDate)}</Detail>
            <Detail label="Uploaded">{formatDateTime(doc.uploadedAt)}</Detail>
            {managed.data && (
              <Detail label="Readable by">
                {managed.data.visibility === 'company'
                  ? 'Every team'
                  : managed.data.accessTeams.join(', ') || '-'}
              </Detail>
            )}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Outline</CardTitle>
          <CardDescription>
            Open a section to read its text, exactly as it is cited in answers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sections.error && <ErrorState message={sections.error} onRetry={sections.reload} />}
          {sections.loading && !sections.data && <ListSkeleton rows={3} />}
          {sections.data?.length === 0 && (
            <EmptyState
              title="No sections"
              description={
                doc.status === 'ready'
                  ? 'This document has no headings to show.'
                  : 'The document has not been indexed (yet).'
              }
            />
          )}
          {sections.data && sections.data.length > 0 && (
            <ul className="space-y-0.5" aria-label="Sections">
              {sections.data.map((entry) => (
                <li key={entry.id} style={{ paddingLeft: `${Math.max(0, entry.level - 1) * 1}rem` }}>
                  <button
                    type="button"
                    onClick={() =>
                      setSection({
                        documentId: doc.id,
                        sectionId: entry.id,
                        label: entry.heading,
                      })
                    }
                    className={cn(
                      'hover:bg-muted w-full rounded-md px-2 py-1 text-left text-sm',
                      'focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                    )}
                  >
                    {entry.heading}
                    {entry.pageStart ? (
                      <span className="text-muted-foreground ml-2 text-xs">
                        p. {entry.pageStart}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {canManage && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Metadata and access</CardTitle>
              <CardDescription>
                Changing these does not re-index the document. Your team always keeps access.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {managed.error && <ErrorState message={managed.error} onRetry={managed.reload} />}
              {!managed.data && !managed.error && <ListSkeleton rows={3} />}
              {managed.data && teams.data && (
                <EditDocumentForm
                  key={`${managed.data.updatedAt}`}
                  document={managed.data}
                  otherTeams={otherTeams}
                  onSaved={reloadAll}
                />
              )}
              {teams.error && <ErrorState message={teams.error} onRetry={teams.reload} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Versions</CardTitle>
              <CardDescription>
                Only the current version is searched. Uploading a new version makes it current.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {versions.error && <ErrorState message={versions.error} onRetry={versions.reload} />}
              {!versions.data && !versions.error && <ListSkeleton rows={2} />}
              {versions.data && <VersionHistory versions={versions.data} />}
              <NewVersionForm documentId={doc.id} onUploaded={reloadAll} />
            </CardContent>
          </Card>
        </>
      )}

      <SectionDialog target={section} onClose={() => setSection(null)} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this document?"
        description={`"${doc.title}" will be permanently deleted with all of its versions and its searchable content. This cannot be undone.`}
        confirmLabel="Delete document"
        onConfirm={async () => {
          await deleteDocument(doc.id);
          navigate('/documents');
        }}
      />
    </PageContainer>
  );
}
