import { Globe, Lock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { humanize } from '@/lib/format';
import type { Visibility } from '../types';

/** Only "ready" documents are searchable; the others are still being, or failed to be, indexed. */
export function StatusBadge({ status }: { status: string }) {
  const variant = status === 'ready' ? 'secondary' : status === 'failed' ? 'destructive' : 'outline';
  return <Badge variant={variant}>{humanize(status)}</Badge>;
}

export function VisibilityBadge({ visibility }: { visibility: Visibility }) {
  return visibility === 'company' ? (
    <Badge variant="outline">
      <Globe data-icon="inline-start" />
      Company-wide
    </Badge>
  ) : (
    <Badge variant="outline">
      <Lock data-icon="inline-start" />
      Restricted
    </Badge>
  );
}
