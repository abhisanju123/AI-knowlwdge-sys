import { Save } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import type { Team } from '@/features/admin/types';
import { errorMessage } from '@/lib/api/client';
import { humanize } from '@/lib/format';
import { updateDocument } from '../api';
import {
  DOCUMENT_CATEGORIES,
  type DocumentCategory,
  type ManagedDocument,
  type Visibility,
} from '../types';
import { TeamCheckboxes } from './TeamCheckboxes';

interface EditDocumentFormProps {
  document: ManagedDocument;
  /** Teams (other than the owner's) the document can be shared with. */
  otherTeams: Team[];
  onSaved: () => void;
}

/** Title, category, visibility and sharing: the metadata an owner-team admin may change. */
export function EditDocumentForm({ document, otherTeams, onSaved }: EditDocumentFormProps) {
  const [title, setTitle] = useState(document.title);
  const [category, setCategory] = useState<DocumentCategory>(
    (DOCUMENT_CATEGORIES as readonly string[]).includes(document.category)
      ? (document.category as DocumentCategory)
      : 'other',
  );
  const [visibility, setVisibility] = useState<Visibility>(document.visibility);
  const [sharedWith, setSharedWith] = useState<string[]>(
    document.accessTeams.filter((slug) => slug !== document.ownerTeam),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError('The title must not be empty.');
      return;
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await updateDocument(document.id, {
        title: title.trim(),
        category,
        visibility,
        ...(visibility === 'restricted' ? { sharedWith } : {}),
      });
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-xl space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="edit-title">Title</Label>
        <Input
          id="edit-title"
          value={title}
          maxLength={200}
          disabled={busy}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="edit-category">Category</Label>
          <Select
            id="edit-category"
            value={category}
            disabled={busy}
            onChange={(event) => setCategory(event.target.value as DocumentCategory)}
          >
            {DOCUMENT_CATEGORIES.map((option) => (
              <option key={option} value={option}>
                {humanize(option)}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-visibility">Who can read it</Label>
          <Select
            id="edit-visibility"
            value={visibility}
            disabled={busy}
            onChange={(event) => setVisibility(event.target.value as Visibility)}
          >
            <option value="restricted">Restricted: my team and selected teams</option>
            <option value="company">Company-wide: every team</option>
          </Select>
        </div>
      </div>
      {visibility === 'restricted' && (
        <TeamCheckboxes
          teams={otherTeams}
          selected={sharedWith}
          onChange={setSharedWith}
          disabled={busy}
        />
      )}
      {error && <ErrorState title="Could not save" message={error} />}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          <Save />
          {busy ? 'Saving...' : 'Save changes'}
        </Button>
        {saved && (
          <span role="status" className="text-sm text-green-700 dark:text-green-400">
            Saved
          </span>
        )}
      </div>
    </form>
  );
}
