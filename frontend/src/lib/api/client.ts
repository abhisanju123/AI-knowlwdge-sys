import axios, { AxiosError } from 'axios';
import { env } from '@/config/env';
import { getApiKey } from '@/lib/auth/session';
import type { ApiErrorBody } from './types';

/** Normalised error thrown by every API call so UI code handles one shape. */
export class ApiError extends Error {
  readonly status: number | null;
  readonly code: string;
  readonly requestId?: string;

  constructor(message: string, status: number | null, code: string, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

/** Longer timeouts for the calls that wait for a language model or for document ingestion. */
export const SLOW_REQUEST_TIMEOUT_MS = 180_000;

export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 15_000,
  headers: { Accept: 'application/json' },
});

apiClient.interceptors.request.use((config) => {
  const key = getApiKey();
  if (key) config.headers.set('Authorization', `Bearer ${key}`);
  return config;
});

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * Registers what happens when the server rejects the stored key (revoked, expired, user
 * deactivated). The auth provider uses it to sign the user out instead of showing failures.
 */
export function onUnauthorized(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (error instanceof AxiosError) {
      if (error.response?.status === 401) unauthorizedHandler?.();

      const body = error.response?.data as Partial<ApiErrorBody> | undefined;
      if (body?.error) {
        return Promise.reject(
          new ApiError(
            body.error.message,
            error.response?.status ?? null,
            body.error.code,
            body.error.requestId,
          ),
        );
      }
      return Promise.reject(
        new ApiError(
          error.response ? 'Request failed' : 'Unable to reach the server',
          error.response?.status ?? null,
          error.code ?? 'NETWORK_ERROR',
        ),
      );
    }
    return Promise.reject(error);
  },
);

/** A message that is safe to show to the user for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Something went wrong. Please try again.';
}
