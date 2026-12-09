import type { Page } from '@playwright/test';

export type Role = 'hrMember' | 'hrAdmin' | 'financeMember' | 'financeAdmin' | 'generalMember';

/** The API key of a test user. They are created per run by the stack and live in memory only. */
export function keyFor(role: Role): string {
  const keys = JSON.parse(process.env.E2E_KEYS ?? '{}') as Record<string, string>;
  const key = keys[role];
  if (!key) throw new Error(`No test key for ${role}: did the backend stack start?`);
  return key;
}

/** Signs in through the login form, like a user. */
export async function signIn(page: Page, role: Role): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('API key').fill(keyFor(role));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/chat');
}

/** Types a question in the chat and sends it. */
export async function ask(page: Page, question: string): Promise<void> {
  await page.getByLabel('Your question').fill(question);
  await page.getByRole('button', { name: 'Send question' }).click();
}
