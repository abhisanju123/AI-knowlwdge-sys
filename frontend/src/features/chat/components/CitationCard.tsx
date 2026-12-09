import { BookOpen, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import type { Citation } from '../types';

interface CitationCardProps {
  citation: Citation;
  onOpen: (citation: Citation) => void;
}

/** One source of an answer: the document and the section, with the supporting excerpt. */
export function CitationCard({ citation, onOpen }: CitationCardProps) {
  return (
    <li className="bg-card rounded-lg border p-3 text-sm" data-testid="citation">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">[{citation.source}]</Badge>
        <FileText className="text-muted-foreground size-4" />
        <span className="font-medium">{citation.documentName}</span>
        <span className="text-muted-foreground">&rsaquo;</span>
        <span>{citation.sectionPath || citation.sectionTitle}</span>
      </div>
      <p className="text-muted-foreground mt-1 text-xs">
        Version {citation.version}
        {citation.effectiveDate ? ` \u00b7 effective ${formatDate(citation.effectiveDate)}` : ''}
        {citation.pageStart ? ` \u00b7 page ${citation.pageStart}` : ''}
      </p>
      {citation.quote && (
        <blockquote className="mt-2 border-l-2 pl-3 text-xs italic">{citation.quote}</blockquote>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpen(citation)}
          disabled={!citation.sectionId}
        >
          <BookOpen />
          Open section
        </Button>
        <Link
          to={`/documents/${citation.documentId}`}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
        >
          View document
        </Link>
      </div>
    </li>
  );
}
