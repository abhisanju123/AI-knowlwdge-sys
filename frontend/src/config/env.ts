/**
 * Typed access to Vite environment variables.
 * Only public (VITE_-prefixed) values live here. Never add secrets.
 */
export const env = {
  appName: import.meta.env.VITE_APP_NAME ?? 'NexaKnowledge AI',
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? '/api/v1',
} as const;
