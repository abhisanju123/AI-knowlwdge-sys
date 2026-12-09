import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { useAsync } from './useAsync';

describe('useAsync', () => {
  it('loads data and reports loading until then', async () => {
    const load = vi.fn().mockResolvedValue(['a']);
    const { result } = renderHook(() => useAsync(load, 'k'));

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(['a']);
    expect(result.current.error).toBeNull();
  });

  it('exposes a safe message when the request fails', async () => {
    const load = vi.fn().mockRejectedValue(new ApiError('Nope', 403, 'FORBIDDEN'));
    const { result } = renderHook(() => useAsync(load, 'k'));

    await waitFor(() => expect(result.current.error).toBe('Nope'));
    expect(result.current.data).toBeUndefined();
  });

  it('does not leak the message of an unexpected error', async () => {
    const load = vi.fn().mockRejectedValue(new Error('SELECT * FROM secrets'));
    const { result } = renderHook(() => useAsync(load, 'k'));

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).not.toContain('secrets');
  });

  it('loads nothing for a null key', () => {
    const load = vi.fn().mockResolvedValue(1);
    const { result } = renderHook(() => useAsync(load, null));

    expect(load).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

  it('never shows the data of another key', async () => {
    const load = vi.fn((_signal: AbortSignal) => Promise.resolve('x'));
    load.mockResolvedValueOnce('first');
    const { result, rerender } = renderHook(({ key }) => useAsync(load, key), {
      initialProps: { key: 'one' },
    });
    await waitFor(() => expect(result.current.data).toBe('first'));

    load.mockResolvedValueOnce('second');
    rerender({ key: 'two' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toBe('second'));
  });

  it('loads again on reload()', async () => {
    const load = vi.fn().mockResolvedValueOnce('one').mockResolvedValueOnce('two');
    const { result } = renderHook(() => useAsync(load, 'k'));
    await waitFor(() => expect(result.current.data).toBe('one'));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toBe('two'));
    expect(load).toHaveBeenCalledTimes(2);
  });
});
