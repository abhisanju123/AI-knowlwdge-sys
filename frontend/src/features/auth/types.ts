export type UserRole = 'admin' | 'member';

/** Response of GET /auth/me: who the server thinks you are (derived from the API key). */
export interface Me {
  user: { id: string; role: UserRole };
  team: { id: string; slug: string };
  apiKey: { id: string };
}
