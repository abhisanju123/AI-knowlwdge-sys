import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { appRoutes } from '@/app/router';
import { AuthProvider } from '@/features/auth/AuthContext';
import { ThemeProvider } from '@/features/theme/ThemeProvider';
import { setApiKey } from '@/lib/auth/session';

/**
 * Mounts the real routes, providers and pages. Only the API modules are mocked by the tests.
 * `signedIn` stores a (fake) key for this tab, so the provider resumes a session via /auth/me.
 */
export function renderApp(path: string, options: { signedIn?: boolean } = {}) {
  if (options.signedIn ?? true) setApiKey('test-key-not-a-secret');
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const view = render(
    <ThemeProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ThemeProvider>,
  );
  return { router, ...view };
}
