import { ACCEPTED_EXTENSIONS } from './types';

/**
 * Early feedback on a chosen file. This only saves a round trip: the server validates the size,
 * the extension AND the file content again, and its answer is the one that counts.
 */
export function validateUploadFile(file: File | null | undefined): string | null {
  if (!file) return 'Choose a file to upload.';
  const dot = file.name.lastIndexOf('.');
  const extension = dot === -1 ? '' : file.name.slice(dot).toLowerCase();
  if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(extension)) {
    return `Unsupported file type. Upload ${ACCEPTED_EXTENSIONS.join(', ')}.`;
  }
  if (file.size === 0) return 'The file is empty.';
  return null;
}
