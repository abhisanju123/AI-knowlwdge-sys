import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listAuditLogs } from '@/features/admin/api';
import { getMe } from '@/features/auth/api';
import { listConversations } from '@/features/chat/api';
import { ApiError } from '@/lib/api/client';
import { getApiKey } from '@/lib/auth/session';
import { makeMe } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

vi.mock('@/features/auth/api');
vi.mock('@/features/chat/api');
vi.mock('@/features/admin/api');

beforeEach(() => {
  vi.mocked(listConversations).mockResolvedValue([]);
});

describe('login and routing', () => {
  it('sends a visitor without a session to the login page', async () => {
    const { router } = renderApp('/chat', { signedIn: false });

    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(getMe).not.toHaveBeenCalled();
  });

  it('rejects an invalid key and keeps no session', async () => {
    vi.mocked(getMe).mockRejectedValue(new ApiError('Invalid', 401, 'UNAUTHORIZED'));
    renderApp('/login', { signedIn: false });

    await userEvent.type(screen.getByLabelText('API key'), 'wrong-key');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('That API key was not accepted.')).toBeInTheDocument();
    expect(getApiKey()).toBeNull();
  });

  it('asks for a key before calling the server', async () => {
    renderApp('/login', { signedIn: false });

    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Enter your API key.')).toBeInTheDocument();
    expect(getMe).not.toHaveBeenCalled();
  });

  it('signs in with an accepted key and opens the chat', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    const { router } = renderApp('/login', { signedIn: false });

    await userEvent.type(screen.getByLabelText('API key'), 'a-valid-key');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/ask about your company/i)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/chat');
    expect(getApiKey()).toBe('a-valid-key');
  });

  it('returns to the page the visitor wanted after signing in', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    const { router } = renderApp('/settings', { signedIn: false });

    await userEvent.type(await screen.findByLabelText('API key'), 'a-valid-key');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
  });

  it('ends the session when the stored key is no longer accepted', async () => {
    vi.mocked(getMe).mockRejectedValue(new ApiError('Invalid', 401, 'UNAUTHORIZED'));
    const { router } = renderApp('/chat');

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(getApiKey()).toBeNull();
  });

  it('signs out and clears the key', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    const { router } = renderApp('/chat');

    await userEvent.click(await screen.findByRole('button', { name: /sign out/i }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(getApiKey()).toBeNull();
  });
});

describe('role based navigation', () => {
  it('shows the admin pages to an admin', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('admin', 'hr'));
    renderApp('/chat');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    for (const name of ['Chat', 'Documents', 'Users', 'Teams', 'Audit logs', 'Settings']) {
      expect(nav).toHaveTextContent(name);
    }
  });

  it('hides the admin pages from a member', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    renderApp('/chat');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(nav).toHaveTextContent('Documents');
    for (const name of ['Users', 'Teams', 'Audit logs']) {
      expect(nav).not.toHaveTextContent(name);
    }
  });

  it('does not load the audit log for a member who opens the URL', async () => {
    vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
    renderApp('/audit-logs');

    expect(await screen.findByText(/you don't have access to this page/i)).toBeInTheDocument();
    expect(listAuditLogs).not.toHaveBeenCalled();
  });
});
