import type { Me, UserRole } from '@/features/auth/types';
import type { ChatMessage, Citation, Conversation } from '@/features/chat/types';
import type { DocumentSummary } from '@/features/documents/types';

export function makeMe(role: UserRole = 'member', team = 'hr'): Me {
  return {
    user: { id: 'user-1', role },
    team: { id: 'team-1', slug: team },
    apiKey: { id: 'key-1' },
  };
}

export function makeCitation(overrides: Partial<Citation> = {}): Citation {
  return {
    source: 1,
    documentId: 'doc-1',
    documentSlug: 'leave-policy',
    documentName: 'Leave Policy',
    sectionId: 'sec-1',
    sectionTitle: 'Annual leave',
    sectionPath: 'Leave Policy > Annual leave',
    version: 2,
    effectiveDate: null,
    pageStart: null,
    pageEnd: null,
    quote: 'Annual leave is 24 working days per year.',
    ...overrides,
  };
}

export function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm-1',
    role: 'assistant',
    content: 'Employees receive 24 days of annual leave [1].',
    answered: true,
    citations: [makeCitation()],
    withheld: false,
    createdAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

export function makeConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1',
    title: 'New conversation',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

export function makeDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id: 'doc-1',
    slug: 'leave-policy',
    title: 'Leave Policy',
    category: 'policy',
    visibility: 'restricted',
    status: 'ready',
    currentVersion: 2,
    effectiveDate: null,
    uploadedAt: '2026-01-01T10:00:00.000Z',
    ownerTeam: 'hr',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}
