import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, onUnauthorized } from '@/lib/api/client';
import { clearApiKey, getApiKey, setApiKey } from '@/lib/auth/session';
import { getMe } from './api';
import type { Me } from './types';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

export interface AuthContextValue {
  status: AuthStatus;
  me: Me | null;
  /** Checks the key with the server and, if accepted, starts the session. Throws ApiError. */
  login: (apiKey: string) => Promise<void>;
  logout: () => void;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ status: AuthStatus; me: Me | null }>(() => ({
    status: getApiKey() ? 'loading' : 'anonymous',
    me: null,
  }));

  const logout = useCallback(() => {
    clearApiKey();
    setState({ status: 'anonymous', me: null });
  }, []);

  // Resume the session of this tab, if there is a stored key and the server still accepts it.
  useEffect(() => {
    if (!getApiKey()) return;
    const controller = new AbortController();
    getMe(controller.signal)
      .then((me) => setState({ status: 'authenticated', me }))
      .catch(() => {
        if (controller.signal.aborted) return;
        clearApiKey();
        setState({ status: 'anonymous', me: null });
      });
    return () => controller.abort();
  }, []);

  // A key that is revoked or expires mid-session ends the session instead of failing quietly.
  useEffect(() => {
    onUnauthorized(() => {
      if (getApiKey()) logout();
    });
    return () => onUnauthorized(null);
  }, [logout]);

  const login = useCallback(async (apiKey: string) => {
    setApiKey(apiKey);
    try {
      const me = await getMe();
      setState({ status: 'authenticated', me });
    } catch (err) {
      clearApiKey();
      if (err instanceof ApiError && err.status === 401) {
        throw new ApiError('That API key was not accepted.', 401, 'UNAUTHORIZED');
      }
      throw err;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status: state.status, me: state.me, login, logout }),
    [state, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
