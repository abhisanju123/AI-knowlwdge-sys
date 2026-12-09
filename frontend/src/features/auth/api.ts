import { apiClient } from '@/lib/api/client';
import type { Me } from './types';

export async function getMe(signal?: AbortSignal): Promise<Me> {
  const response = await apiClient.get<Me>('/auth/me', { signal });
  return response.data;
}
