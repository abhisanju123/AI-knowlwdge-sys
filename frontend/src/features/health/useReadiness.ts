import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api/client';
import { getReadiness } from './api';
import type { ReadinessResponse } from './types';

interface ReadinessState {
  data: ReadinessResponse | null;
  error: string | null;
  loading: boolean;
}

export function useReadiness() {
  const [state, setState] = useState<ReadinessState>({ data: null, error: null, loading: true });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    getReadiness(controller.signal)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const message = err instanceof ApiError ? err.message : 'Unexpected error';
        setState({ data: null, error: message, loading: false });
      });

    return () => controller.abort();
  }, [reloadToken]);

  const refresh = useCallback(() => {
    setState((prev) => ({ ...prev, loading: true }));
    setReloadToken((token) => token + 1);
  }, []);

  return { ...state, refresh };
}
