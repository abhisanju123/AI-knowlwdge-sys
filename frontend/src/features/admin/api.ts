import { apiClient } from '@/lib/api/client';
import type { AuditLogPage, AuditOutcome, Team, TeamUser } from './types';

export async function listTeams(signal?: AbortSignal): Promise<Team[]> {
  const response = await apiClient.get<{ teams: Team[] }>('/admin/teams', { signal });
  return response.data.teams;
}

export async function listUsers(signal?: AbortSignal): Promise<TeamUser[]> {
  const response = await apiClient.get<{ users: TeamUser[] }>('/admin/users', { signal });
  return response.data.users;
}

export async function setUserActive(id: string, isActive: boolean): Promise<TeamUser> {
  const response = await apiClient.patch<{ user: TeamUser }>(`/admin/users/${id}`, { isActive });
  return response.data.user;
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiClient.post(`/admin/api-keys/${id}/revoke`);
}

export async function listAuditLogs(
  params: { page: number; limit: number; action?: string; outcome?: AuditOutcome | '' },
  signal?: AbortSignal,
): Promise<AuditLogPage> {
  const response = await apiClient.get<AuditLogPage>('/admin/audit-logs', {
    params: {
      page: params.page,
      limit: params.limit,
      action: params.action || undefined,
      outcome: params.outcome || undefined,
    },
    signal,
  });
  return response.data;
}
