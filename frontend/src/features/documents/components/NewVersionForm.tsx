import { Loader2, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api/client';
import { uploadVersion } from '../api';
import { ACCEPTED_EXTENSIONS, type IngestionResult } from '../types';
import { validateUploadFile } from '../validation';

interface NewVersionFormProps {
  documentId: string;
  onUploaded: (result: IngestionResult) => void;
}

/** Uploads a new version. Older versions stay in the history but are no longer searched. */
export function NewVersionForm({ documentId, onUploaded }: NewVersionFormProps) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [effectiveDate, setEffectiveDate] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validateUploadFile(file);
    setFileError(problem);
    if (problem || !file) return;

    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await uploadVersion(documentId, {
        file,
        effectiveDate: effectiveDate || undefined,
        changeNote: changeNote.trim() || undefined,
      });
      setMessage(`Version ${result.version.versionNumber} was uploaded and is now current.`);
      setFile(null);
      setEffectiveDate('');
      setChangeNote('');
      setFormKey((key) => key + 1);
      onUploaded(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-xl space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="version-file">New version file</Label>
        <Input
          key={formKey}
          id="version-file"
          type="file"
          accept={ACCEPTED_EXTENSIONS.join(',')}
          disabled={busy}
          aria-invalid={fileError ? true : undefined}
          onChange={(event) => {
            const chosen = event.target.files?.[0] ?? null;
            setFile(chosen);
            setFileError(chosen ? validateUploadFile(chosen) : null);
          }}
        />
        {fileError && (
          <p role="alert" className="text-destructive text-xs">
            {fileError}
          </p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="version-date">Effective date (optional)</Label>
          <Input
            id="version-date"
            type="date"
            value={effectiveDate}
            disabled={busy}
            onChange={(event) => setEffectiveDate(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="version-note">What changed (optional)</Label>
        <Textarea
          id="version-note"
          value={changeNote}
          maxLength={1000}
          disabled={busy}
          onChange={(event) => setChangeNote(event.target.value)}
        />
      </div>
      {error && <ErrorState title="Upload failed" message={error} />}
      {message && (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          {message}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Upload />}
        {busy ? 'Uploading and indexing...' : 'Upload new version'}
      </Button>
    </form>
  );
}
