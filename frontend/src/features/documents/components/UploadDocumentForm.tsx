import { CheckCircle2, Loader2, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState } from '@/components/states';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Team } from '@/features/admin/types';
import { errorMessage } from '@/lib/api/client';
import { humanize } from '@/lib/format';
import { uploadDocument } from '../api';
import {
  ACCEPTED_EXTENSIONS,
  DOCUMENT_CATEGORIES,
  type DocumentCategory,
  type IngestionResult,
  type Visibility,
} from '../types';
import { validateUploadFile } from '../validation';
import { TeamCheckboxes } from './TeamCheckboxes';

/** Teams the new document can be shared with (the caller's own team is excluded). */
export function UploadDocumentForm({ otherTeams }: { otherTeams: Team[] }) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('other');
  const [visibility, setVisibility] = useState<Visibility>('restricted');
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [effectiveDate, setEffectiveDate] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IngestionResult | null>(null);
  const [formKey, setFormKey] = useState(0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateUploadFile(file);
    setFileError(problem);
    if (problem || !file) return;

    setBusy(true);
    setError(null);
    try {
      setResult(
        await uploadDocument({
          file,
          title: title.trim() || undefined,
          category,
          visibility,
          sharedWith: visibility === 'restricted' ? sharedWith : undefined,
          effectiveDate: effectiveDate || undefined,
          changeNote: changeNote.trim() || undefined,
        }),
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setFile(null);
    setTitle('');
    setCategory('other');
    setVisibility('restricted');
    setSharedWith([]);
    setEffectiveDate('');
    setChangeNote('');
    setResult(null);
    setError(null);
    setFileError(null);
    setFormKey((key) => key + 1); // clears the native file input
  }

  if (result) {
    return (
      <div className="space-y-4">
        <Alert>
          <AlertTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-green-600" />
            &ldquo;{result.document.title}&rdquo; was uploaded and indexed
          </AlertTitle>
          <AlertDescription>
            Version {result.version.versionNumber}: {result.stats.sections} sections,{' '}
            {result.stats.chunks} searchable passages
            {result.stats.pages ? `, ${result.stats.pages} pages` : ''}.
          </AlertDescription>
        </Alert>
        <div className="flex gap-2">
          <Link to={`/documents/${result.document.id}`} className={buttonVariants()}>
            View document
          </Link>
          <Button variant="outline" onClick={reset}>
            Upload another
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-5" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="upload-file">Document file</Label>
        <Input
          key={formKey}
          id="upload-file"
          type="file"
          accept={ACCEPTED_EXTENSIONS.join(',')}
          disabled={busy}
          aria-invalid={fileError ? true : undefined}
          aria-describedby="upload-file-help"
          onChange={(event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            setFileError(chosen ? validateUploadFile(chosen) : null);
          }}
        />
        <p id="upload-file-help" className="text-muted-foreground text-xs">
          PDF, DOCX, TXT or Markdown. The server checks the file type, content and size.
        </p>
        {fileError && (
          <p role="alert" className="text-destructive text-xs">
            {fileError}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="upload-title">Title (optional)</Label>
        <Input
          id="upload-title"
          value={title}
          maxLength={200}
          disabled={busy}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Taken from the document if left blank"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="upload-category">Category</Label>
          <Select
            id="upload-category"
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
          <Label htmlFor="upload-visibility">Who can read it</Label>
          <Select
            id="upload-visibility"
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

      <div className="space-y-1.5">
        <Label htmlFor="upload-date">Effective date (optional)</Label>
        <Input
          id="upload-date"
          type="date"
          value={effectiveDate}
          disabled={busy}
          onChange={(event) => setEffectiveDate(event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="upload-note">Note (optional)</Label>
        <Textarea
          id="upload-note"
          value={changeNote}
          maxLength={1000}
          disabled={busy}
          onChange={(event) => setChangeNote(event.target.value)}
          placeholder="Why this document is being added"
        />
      </div>

      {error && <ErrorState title="Upload failed" message={error} />}

      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Upload />}
        {busy ? 'Uploading and indexing...' : 'Upload and index'}
      </Button>
      {busy && (
        <p role="status" className="text-muted-foreground text-xs">
          The document is being read, split into sections and embedded. Large files can take a
          minute.
        </p>
      )}
    </form>
  );
}
