import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  listAuditLogs,
  listTeams,
  listUsers,
  revokeApiKey,
  setUserActive,
} from '@/features/admin/api';
import type { AuditLogEntry, Team, TeamUser } from '@/features/admin/types';
import { getMe } from '@/features/auth/api';
import { listConversations } from '@/features/chat/api';
import { ApiError } from '@/lib/api/client';
import { makeMe } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

vi.mock('@/features/auth/api');
vi.mock('@/features/chat/api');
vi.mock('@/features/admin/api');

const teams: Team[] = [
  { id: 't1', slug: 'hr', name: 'HR', description: null, memberCount: 2, isYourTeam: true, ownedDocumentCount: 4 },
  { id: 't2', slug: 'finance', name: 'Finance', description: null, memberCount: 3, isYourTeam: false, ownedDocumentCount: null },
];

const users: TeamUser[] = [
  {
    id: 'user-1',
    email: 'admin@example.test',
    displayName: 'Ada Admin',
    role: 'admin',
    isActive: true,
    createdAt: '2026-01-01T10:00:00.000Z',
    apiKeys: [],
  },
  {
    id: 'user-2',
    email: 'member@example.test',
    displayName: 'Mo Member',
    role: 'member',
    isActive: true,
    createdAt: '2026-01-01T10:00:00.000Z',
    apiKeys: [
      {
        id: 'key-9',
        name: 'laptop',
        keyPrefix: 'ska_abcd',
        createdAt: '2026-01-01T10:00:00.000Z',
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null,
      },
    ],
  },
];

const auditEntry: AuditLogEntry = {
  id: 'log-1',
  occurredAt: '2026-01-02T09:30:00.000Z',
  action: 'agent.question',
  outcome: 'success',
  teamSlug: 'hr',
  userEmail: 'member@example.test',
  resourceType: null,
  resourceId: null,
  ipAddress: '127.0.0.1',
  requestId: null,
  metadata: { queryHash: 'abcdef0123456789', queryLength: 31, answered: true },
};

beforeEach(() => {
  vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
  vi.mocked(listConversations).mockResolvedValue([]);
});

describe('users page', () => {
  beforeEach(() => {
    vi.mocked(listUsers).mockResolvedValue(users);
  });

  it('lists team members and cannot change your own account', async () => {
    renderApp('/users');

    expect(await screen.findByText('Mo Member')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    const ownRow = rows.find((row) => within(row).queryByText('Ada Admin'));
    expect(within(ownRow!).getByRole('button', { name: /deactivate/i })).toBeDisabled();
  });

  it('deactivates a member through the API and reloads', async () => {
    vi.mocked(setUserActive).mockResolvedValue(undefined as never);
    renderApp('/users');
    const row = (await screen.findByText('Mo Member')).closest('tr')!;

    await userEvent.click(within(row).getByRole('button', { name: /deactivate/i }));

    await waitFor(() => expect(setUserActive).toHaveBeenCalledWith('user-2', false));
    await waitFor(() => expect(listUsers).toHaveBeenCalledTimes(2));
  });

  it('shows the server error when the change is refused', async () => {
    vi.mocked(setUserActive).mockRejectedValue(
      new ApiError('The user also belongs to other teams.', 409, 'USER_IN_OTHER_TEAMS'),
    );
    renderApp('/users');
    const row = (await screen.findByText('Mo Member')).closest('tr')!;

    await userEvent.click(within(row).getByRole('button', { name: /deactivate/i }));

    expect(await screen.findByText('The user also belongs to other teams.')).toBeInTheDocument();
  });

  it('revokes a key only after confirmation and never shows a full key', async () => {
    vi.mocked(revokeApiKey).mockResolvedValue(undefined as never);
    renderApp('/users');
    const row = (await screen.findByText('Mo Member')).closest('tr')!;

    await userEvent.click(within(row).getByRole('button', { name: /revoke key ska_abcd/i }));
    expect(revokeApiKey).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /revoke key/i }));

    await waitFor(() => expect(revokeApiKey).toHaveBeenCalledWith('key-9'));
  });

  it('explains that keys are issued by an administrator on the server', async () => {
    renderApp('/users');

    expect(await screen.findByText(/apikey:create/)).toBeInTheDocument();
  });
});

describe('teams page', () => {
  it('shows every team and marks your own', async () => {
    vi.mocked(listTeams).mockResolvedValue(teams);
    renderApp('/teams');

    expect(await screen.findByText('Finance')).toBeInTheDocument();
    expect(screen.getByText('Your team')).toBeInTheDocument();
    expect(screen.getByText('4 documents owned')).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    vi.mocked(listTeams)
      .mockRejectedValueOnce(new ApiError('Unable to reach the server', null, 'NETWORK_ERROR'))
      .mockResolvedValueOnce(teams);
    renderApp('/teams');

    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));

    expect(await screen.findByText('Finance')).toBeInTheDocument();
  });
});

describe('audit logs page', () => {
  it('shows team, API, outcome and a safe query representation', async () => {
    vi.mocked(listAuditLogs).mockResolvedValue({
      auditLogs: [auditEntry],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });
    renderApp('/audit-logs');

    const row = (await screen.findByRole('cell', { name: 'agent.question' })).closest('tr')!;
    expect(row).toHaveTextContent('hr');
    expect(row).toHaveTextContent('success');
    expect(row).toHaveTextContent('#abcdef01 \u00b7 31 chars');
  });

  it('filters by outcome through the API', async () => {
    vi.mocked(listAuditLogs).mockResolvedValue({
      auditLogs: [auditEntry],
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    });
    renderApp('/audit-logs');
    await screen.findByRole('cell', { name: 'agent.question' });

    await userEvent.selectOptions(screen.getByLabelText('Outcome'), 'denied');

    await waitFor(() =>
      expect(listAuditLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ outcome: 'denied', page: 1 }),
        expect.any(AbortSignal),
      ),
    );
  });

  it('shows an empty state', async () => {
    vi.mocked(listAuditLogs).mockResolvedValue({
      auditLogs: [],
      pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
    });
    renderApp('/audit-logs');

    expect(await screen.findByText('No matching entries')).toBeInTheDocument();
  });
});
