import { describe, expect, it } from 'vitest';
import { validateUploadFile } from './validation';

function file(name: string, content = 'x'): File {
  return new File([content], name);
}

describe('validateUploadFile', () => {
  it.each(['policy.pdf', 'handbook.docx', 'notes.txt', 'readme.md', 'POLICY.PDF'])(
    'accepts %s',
    (name) => {
      expect(validateUploadFile(file(name))).toBeNull();
    },
  );

  it.each(['malware.exe', 'archive.zip', 'page.html', 'script.js', 'no-extension'])(
    'rejects %s by its extension',
    (name) => {
      expect(validateUploadFile(file(name))).toMatch(/unsupported file type/i);
    },
  );

  it('rejects an empty file', () => {
    expect(validateUploadFile(file('empty.txt', ''))).toMatch(/empty/i);
  });

  it('asks for a file when none is chosen', () => {
    expect(validateUploadFile(null)).toMatch(/choose a file/i);
    expect(validateUploadFile(undefined)).toMatch(/choose a file/i);
  });
});
