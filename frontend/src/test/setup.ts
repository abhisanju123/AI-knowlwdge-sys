import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { clearApiKey } from '@/lib/auth/session';

afterEach(() => {
  cleanup();
  // Calls and queued results of the mocked API modules must not leak between tests.
  vi.resetAllMocks();
  clearApiKey(); // also drops the in-memory copy of the key
  window.sessionStorage.clear();
  window.localStorage.clear();
});
