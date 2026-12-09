import { apiClient } from '@/lib/api/client';
import type { ReadinessResponse } from './types';

/**
 * The readiness endpoint answers 503 with a full body when a dependency is down.
 * We still want that body, so both 200 and 503 are treated as valid responses.
 */
export async function getReadiness(signal?: AbortSignal): Promise<ReadinessResponse> {
  const response = await apiClient.get<ReadinessResponse>('/health/ready', {
    signal,
    validateStatus: (status) => status === 200 || status === 503,
  });
  return response.data;
}
