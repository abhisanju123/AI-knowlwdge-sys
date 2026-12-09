export type UserRole = 'admin' | 'member';

/**
 * The authenticated caller, built ONLY on the server from a verified API key.
 * Team identity (`teamId`) always comes from here; it is never read from a request
 * body, query string, header or from the text of a user's question.
 */
export interface Principal {
  apiKeyId: string;
  userId: string;
  role: UserRole;
  teamId: string;
  teamSlug: string;
}
