import { Navigate, type RouteObject } from 'react-router-dom';
import { AppShell } from '@/layouts/AppShell';
import { AuditLogsPage } from '@/pages/AuditLogsPage';
import { ChatPage } from '@/pages/ChatPage';
import { DocumentDetailPage } from '@/pages/DocumentDetailPage';
import { DocumentsPage } from '@/pages/DocumentsPage';
import { DocumentUploadPage } from '@/pages/DocumentUploadPage';
import { LoginPage } from '@/pages/LoginPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { TeamsPage } from '@/pages/TeamsPage';
import { UsersPage } from '@/pages/UsersPage';
import { RequireAuth } from './RequireAuth';

/** Exported separately so tests can mount the same routes in a memory router. */
export const appRoutes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, element: <Navigate to="/chat" replace /> },
          { path: 'chat', element: <ChatPage /> },
          { path: 'chat/:conversationId', element: <ChatPage /> },
          { path: 'documents', element: <DocumentsPage /> },
          { path: 'documents/new', element: <DocumentUploadPage /> },
          { path: 'documents/:documentId', element: <DocumentDetailPage /> },
          { path: 'users', element: <UsersPage /> },
          { path: 'teams', element: <TeamsPage /> },
          { path: 'audit-logs', element: <AuditLogsPage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];