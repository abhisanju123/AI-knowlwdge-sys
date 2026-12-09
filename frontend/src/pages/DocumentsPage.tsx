import { FilePlus2, FileText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { Pagination } from '@/components/Pagination';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/states';
import { buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useMe } from '@/features/auth/useAuth';
import { listDocuments } from '@/features/documents/api';
import { DocumentTable } from '@/features/documents/components/DocumentTable';
import { DOCUMENT_CATEGORIES } from '@/features/documents/types';
import { useAsync } from '@/hooks/useAsync';
import { humanize } from '@/lib/format';

const PAGE_SIZE = 20;

export function DocumentsPage() {
  const me = useMe();
  const isAdmin = me.user.role === 'admin';
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState('');
  const documents = useAsync(
    (signal) => listDocuments({ page, limit: PAGE_SIZE, category }, signal),
    `documents:${page}:${category}`,
  );

  const upload = isAdmin && (
    <Link to="/documents/new" className={buttonVariants()}>
      <FilePlus2 />
      Upload document
    </Link>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Documents"
        description="The documents your team can read. Questions are answered only from the ones that are ready."
        actions={upload || undefined}
      />

      <div className="max-w-xs space-y-1.5">
        <Label htmlFor="category-filter">Category</Label>
        <Select
          id="category-filter"
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setPage(1);
          }}
        >
          <option value="">All categories</option>
          {DOCUMENT_CATEGORIES.map((option) => (
            <option key={option} value={option}>
              {humanize(option)}
            </option>
          ))}
        </Select>
      </div>

      {documents.error && <ErrorState message={documents.error} onRetry={documents.reload} />}
      {documents.loading && !documents.data && <ListSkeleton />}

      {documents.data && documents.data.documents.length === 0 && (
        <EmptyState
          icon={<FileText className="size-8" />}
          title={category ? 'No documents in this category' : 'No documents yet'}
          description={
            isAdmin
              ? 'Upload a PDF, DOCX, TXT or Markdown file to get started.'
              : 'Ask an administrator of the owning team to upload documents.'
          }
          action={upload || undefined}
        />
      )}

      {documents.data && documents.data.documents.length > 0 && (
        <div className="space-y-3">
          <DocumentTable documents={documents.data.documents} yourTeam={me.team.slug} />
          <Pagination
            page={documents.data.pagination.page}
            totalPages={documents.data.pagination.totalPages}
            total={documents.data.pagination.total}
            onPageChange={setPage}
          />
        </div>
      )}
    </PageContainer>
  );
}
