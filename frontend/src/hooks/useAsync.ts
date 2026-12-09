import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api/client';

interface Settled<T> {
  /** The request this result belongs to (`<key>#<reload counter>`). */
  request: string;
  data?: T;
  error?: string;
}

export interface AsyncState<T> {
  /** Result for the current `key`; undefined while loading it for the first time. */
  data: T | undefined;
  error: string | null;
  /** True until the request for the current key has finished. */
  loading: boolean;
  reload: () => void;
}

/**
 * Loads data when `key` changes (and again on `reload()`), cancelling the previous request.
 * `key` must identify everything `load` depends on (ids, page, filters). Passing `null` loads
 * nothing (for example while a dialog is closed).
 */
export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string | null,
): AsyncState<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [counter, setCounter] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const request = key === null ? null : `${key}#${counter}`;

  useEffect(() => {
    if (request === null) return;
    const controller = new AbortController();
    loadRef
      .current(controller.signal)
      .then((data) => setSettled({ request, data }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ request, error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [request]);

  const reload = useCallback(() => setCounter((value) => value + 1), []);

  const current = request !== null && settled?.request === request;
  // Keep showing the previous data of the SAME key while it reloads, never another key's.
  const sameKey = key !== null && settled?.request.startsWith(`${key}#`);
  return {
    data: sameKey ? settled?.data : undefined,
    error: current ? (settled?.error ?? null) : null,
    loading: request !== null && !current,
    reload,
  };
}
