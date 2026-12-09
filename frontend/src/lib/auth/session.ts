/**
 * Holds the API key of the signed-in user for this browser tab.
 *
 * The key is kept in sessionStorage (not localStorage): it disappears when the tab is closed and
 * is never shared with other tabs. It is only ever sent to the API in the Authorization header.
 * The backend decides the team and role from it; the UI never sends or trusts a team.
 */
const STORAGE_KEY = 'ska.apiKey';

let cached: string | null | undefined;

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null; // storage blocked (private mode, policies): the session lives in memory only
  }
}

export function getApiKey(): string | null {
  if (cached === undefined) cached = storage()?.getItem(STORAGE_KEY) ?? null;
  return cached;
}

export function setApiKey(key: string): void {
  cached = key;
  storage()?.setItem(STORAGE_KEY, key);
}

export function clearApiKey(): void {
  cached = null;
  storage()?.removeItem(STORAGE_KEY);
}
