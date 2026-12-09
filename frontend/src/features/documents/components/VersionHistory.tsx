import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatBytes, formatDate, formatDateTime } from '@/lib/format';
import type { VersionHistoryEntry } from '../types';
import { StatusBadge } from './StatusBadges';

export function VersionHistory({ versions }: { versions: VersionHistoryEntry[] }) {
  return (
    <Table aria-label="Version history">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Version</TableHead>
          <TableHead>File</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Effective</TableHead>
          <TableHead>Sections</TableHead>
          <TableHead>Uploaded</TableHead>
          <TableHead>Note</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.map((version) => (
          <TableRow key={version.versionNumber}>
            <TableCell className="font-medium">
              v{version.versionNumber}
              {version.isCurrent && (
                <Badge variant="secondary" className="ml-1.5">
                  Current
                </Badge>
              )}
            </TableCell>
            <TableCell>
              {version.sourceFilename}
              <span className="text-muted-foreground ml-1 text-xs">
                ({formatBytes(version.fileSizeBytes)})
              </span>
            </TableCell>
            <TableCell>
              <StatusBadge status={version.status} />
            </TableCell>
            <TableCell>{formatDate(version.effectiveDate)}</TableCell>
            <TableCell>{version.sectionCount ?? '-'}</TableCell>
            <TableCell>{formatDateTime(version.uploadedAt)}</TableCell>
            <TableCell className="max-w-56 truncate" title={version.changeNote ?? undefined}>
              {version.changeNote ?? '-'}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
