import { Link } from 'react-router-dom';
import { ErrorState, ListSkeleton } from '@/components/states';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAsync } from '@/hooks/useAsync';
import { getSection } from '../api';

export interface SectionTarget {
  documentId: string;
  sectionId: string;
  /** Shown while the section loads (and if it cannot be loaded). */
  label: string;
}

interface SectionDialogProps {
  target: SectionTarget | null;
  onClose: () => void;
}

/**
 * Shows one section of a document. The text comes from GET /documents/:id/sections/:sectionId,
 * so it is only shown if the server says this team may read it: a stale or forged id gets the
 * same "not found" as a missing one. Text is rendered as plain text, never as HTML.
 */
export function SectionDialog({ target, onClose }: SectionDialogProps) {
  const section = useAsync(
    (signal) => getSection(target!.documentId, target!.sectionId, signal),
    target ? `${target.documentId}/${target.sectionId}` : null,
  );

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{section.data?.heading ?? target?.label ?? 'Section'}</DialogTitle>
          <DialogDescription>
            {section.data
              ? `${section.data.documentName} \u00b7 version ${section.data.version} \u00b7 ${section.data.sectionPath}`
              : 'Loading the section...'}
          </DialogDescription>
        </DialogHeader>

        {section.loading && !section.data && <ListSkeleton rows={3} />}
        {section.error && (
          <ErrorState
            title="Section unavailable"
            message={section.error}
            onRetry={section.reload}
          />
        )}
        {section.data && (
          <>
            <div className="space-y-3" data-testid="section-passages">
              {section.data.passages.map((passage) => (
                <p key={passage.ordinal} className="text-sm leading-relaxed whitespace-pre-wrap">
                  {passage.content}
                </p>
              ))}
            </div>
            <Link
              to={`/documents/${section.data.documentId}`}
              onClick={onClose}
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              View document
            </Link>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
