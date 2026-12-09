import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listTeams } from '@/features/admin/api';
import { getMe } from '@/features/auth/api';
import { listConversations } from '@/features/chat/api';
import { listDocuments, uploadDocument } from '@/features/documents/api';
import { ApiError } from '@/lib/api/client';
import { makeDocument, makeMe } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

vi.mock('@/features/auth/api');
vi.mock('@/features/chat/api');
vi.mock('@/features/admin/api');
vi.mock('@/features/documents/api');

const PAGINATION = { page: 1, limit: 20, total: 1, totalPages: 1 };

beforeEach(() => {
  vi.mocked(listConversations).mockResolvedValue([]);
  vi.mocked(listTeams).mockResolvedValue([]);
});

describe('documents page', () => {
  it('lists documents with status and version, without upload for a member', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    vi.mocked(listDocuments).mockResolvedValue({
      documents: [makeDocument(), makeDocument({ id: 'doc-2', title: 'Broken', status: 'failed' })],
      pagination: PAGINATION,
    });
    renderApp('/documents');

    const link = await screen.findByRole('link', { name: 'Leave Policy' });
    const row = link.closest('tr')!;
    expect(row).toHaveTextContent('v2');
    expect(row).toHaveTextContent(/ready/i);
    expect(screen.getByRole('link', { name: 'Broken' }).closest('tr')).toHaveTextContent(/failed/i);
    expect(screen.queryByRole('link', { name: /upload document/i })).not.toBeInTheDocument();
  });

  it('offers the upload to an admin', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
    vi.mocked(listDocuments).mockResolvedValue({ documents: [makeDocument()], pagination: PAGINATION });
    renderApp('/documents');

    expect(await screen.findByRole('link', { name: /upload document/i })).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    vi.mocked(listDocuments).mockResolvedValue({
      documents: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    renderApp('/documents');

    expect(await screen.findByText('No documents yet')).toBeInTheDocument();
  });

  it('shows an error and retries', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    vi.mocked(listDocuments)
      .mockRejectedValueOnce(new ApiError('Unable to reach the server', null, 'NETWORK_ERROR'))
      .mockResolvedValueOnce({ documents: [makeDocument()], pagination: PAGINATION });
    renderApp('/documents');

    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));

    expect(await screen.findByRole('link', { name: 'Leave Policy' })).toBeInTheDocument();
  });
});

describe('upload page', () => {
  const user = userEvent.setup({ applyAccept: false });

  it('is not available to a member', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    renderApp('/documents/new');

    expect(await screen.findByText(/only administrators can upload/i)).toBeInTheDocument();
    expect(listTeams).not.toHaveBeenCalled();
  });

  it('refuses an unsupported file type without calling the API', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
    renderApp('/documents/new');

    await user.upload(await screen.findByLabelText('Document file'), new File(['x'], 'run.exe'));
    await user.click(screen.getByRole('button', { name: /upload and index/i }));

    expect(await screen.findAllByText(/unsupported file type/i)).not.toHaveLength(0);
    expect(uploadDocument).not.toHaveBeenCalled();
  });

  it('uploads a valid file and reports the indexing result', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
    vi.mocked(uploadDocument).mockResolvedValue({
      document: { id: 'doc-5', slug: 'travel', title: 'Travel Policy' },
      version: { id: 'v1', versionNumber: 1 },
      stats: { pages: null, sections: 4, chunks: 9 },
    });
    renderApp('/documents/new');
    const file = new File(['# Travel'], 'travel.md', { type: 'text/markdown' });

    await user.upload(await screen.findByLabelText('Document file'), file);
    await user.click(screen.getByRole('button', { name: /upload and index/i }));

    expect(await screen.findByText(/travel policy.*uploaded and indexed/i)).toBeInTheDocument();
    expect(screen.getByText(/4 sections/)).toBeInTheDocument();
    expect(uploadDocument).toHaveBeenCalledWith(expect.objectContaining({ file }));
  });

  it('shows the reason when the server rejects the file', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
    vi.mocked(uploadDocument).mockRejectedValue(
      new ApiError('The file content does not match its type.', 400, 'INVALID_FILE'),
    );
    renderApp('/documents/new');

    await user.upload(
      await screen.findByLabelText('Document file'),
      new File(['not a pdf'], 'fake.pdf'),
    );
    await user.click(screen.getByRole('button', { name: /upload and index/i }));

    expect(
      await screen.findByText('The file content does not match its type.'),
    ).toBeInTheDocument();
  });
});
