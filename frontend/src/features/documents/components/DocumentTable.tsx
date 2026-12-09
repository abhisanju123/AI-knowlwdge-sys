import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDate, humanize } from '@/lib/format';
import type { DocumentSummary } from '../types';
import { StatusBadge, VisibilityBadge } from './StatusBadges';

/** The documents the signed-in team may read, with ingestion status and version. */
export function DocumentTable({
  documents,
  yourTeam,
}: {
  documents: DocumentSummary[];
  yourTeam: string;
}) {
  return (
    <Table aria-label="Documents">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Title</TableHead>
          <TableHead>Category</TableHead>
          <TableHead>Access</TableHead>
          <TableHead>Owner</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Version</TableHead>
          <TableHead>Effective</TableHead>
          <TableHead>Updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {documents.map((document) => (
          <TableRow key={document.id}>
            <TableCell className="max-w-72 font-medium">
              <Link
                to={`/documents/${document.id}`}
                className="hover:underline focus-visible:underline"
              >
                {document.title}
              </Link>
            </TableCell>
            <TableCell>{humanize(document.category)}</TableCell>
            <TableCell>
              <VisibilityBadge visibility={document.visibility} />
            </TableCell>
            <TableCell>
              {document.ownerTeam ?? '-'}
              {document.ownerTeam === yourTeam && (
                <Badge variant="secondary" className="ml-1.5">
                  Your team
                </Badge>
              )}
            </TableCell>
            <TableCell>
              <StatusBadge status={document.status} />
            </TableCell>
            <TableCell>{document.currentVersion ? `v${document.currentVersion}` : '-'}</TableCell>
            <TableCell>{formatDate(document.effectiveDate)}</TableCell>
            <TableCell>{formatDate(document.updatedAt)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
