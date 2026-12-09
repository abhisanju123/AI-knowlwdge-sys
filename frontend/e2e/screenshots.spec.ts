import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ask, signIn } from './helpers.js';

/**
 * Captures the README screenshots from the real stack with the real language model. It only
 * runs when asked to, because it needs Ollama and takes minutes:
 *
 *   PowerShell:  $env:E2E_MODE = "real"; $env:E2E_SCREENSHOTS = "1"
 *                npx playwright test e2e/screenshots.spec.ts
 *
 * Images go to docs/screenshots/. They show only the sample company dataset and test users.
 */
test.skip(process.env.E2E_SCREENSHOTS !== '1', 'set E2E_SCREENSHOTS=1 (and E2E_MODE=real)');

const OUT = path.resolve(import.meta.dirname, '../../docs/screenshots');
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });

test.use({ viewport: { width: 1360, height: 820 } });

test('screenshots of every screen', async ({ browser }) => {
  // Login
  const anonymous = await (
    await browser.newContext({ viewport: { width: 1360, height: 820 } })
  ).newPage();
  await anonymous.goto('/login');
  await expect(anonymous.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await shot(anonymous, '01-login');

  // HR member: an answer with citations, and the cited section
  const hr = await (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage();
  await signIn(hr, 'hrMember');
  await expect(hr.getByText(/ask about your company's documents/i)).toBeVisible();
  await shot(hr, '02-chat-empty');

  await ask(hr, 'How many days of annual leave do employees get, and how many can I carry over?');
  await expect(hr.getByTestId('citation').first()).toBeVisible();
  await shot(hr, '03-chat-answer-with-citations');

  await hr.getByTestId('citation').first().getByRole('button', { name: 'Open section' }).click();
  await expect(hr.getByRole('dialog')).toContainText('Annual');
  await shot(hr, '04-source-section');
  await hr.keyboard.press('Escape');

  await ask(hr, "What is the company's policy on pets in the office?");
  await expect(hr.getByTestId('message-assistant').last()).toContainText("I don't know");
  await shot(hr, '05-chat-i-dont-know');

  // Finance member: the same salary question HR can answer
  const finance = await (
    await browser.newContext({ viewport: { width: 1360, height: 820 } })
  ).newPage();
  await signIn(finance, 'financeMember');
  await ask(finance, 'What is the salary range for Band C?');
  await expect(finance.getByTestId('message-assistant')).toContainText("I don't know");
  await shot(finance, '06-team-isolation-finance');

  // HR admin: documents, details, upload, users, teams, audit logs, settings
  const admin = await (
    await browser.newContext({ viewport: { width: 1360, height: 820 } })
  ).newPage();
  await signIn(admin, 'hrAdmin');
  const nav = admin.getByRole('navigation', { name: 'Main' });

  await nav.getByText('Documents').click();
  await expect(admin.getByRole('link', { name: 'Salary Bands and Compensation' })).toBeVisible();
  await shot(admin, '07-documents');

  await admin.getByRole('link', { name: 'Leave Policy' }).click();
  await expect(admin.getByRole('heading', { name: 'Versions' })).toBeVisible();
  await shot(admin, '08-document-details');

  await admin.goto('/documents/new');
  await expect(admin.getByLabel('Document file')).toBeVisible();
  await shot(admin, '09-upload');

  await nav.getByText('Users').click();
  await expect(admin.getByRole('table', { name: 'Users' })).toContainText('HR User');
  await shot(admin, '10-users');

  await nav.getByText('Teams').click();
  await expect(admin.getByRole('list', { name: 'Teams' })).toContainText('Finance');
  await shot(admin, '11-teams');

  await nav.getByText('Audit logs').click();
  await expect(admin.getByRole('table', { name: 'Audit log' })).toContainText('agent.question');
  await shot(admin, '12-audit-logs');

  await nav.getByText('Settings').click();
  await expect(admin.getByText('PostgreSQL')).toBeVisible();
  await shot(admin, '13-settings');

  // Phone-sized chat
  const phone = await (
    await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true })
  ).newPage();
  await signIn(phone, 'generalMember');
  await ask(phone, 'How much is the home office stipend?');
  await expect(phone.getByTestId('citation').first()).toBeVisible();
  await shot(phone, '14-mobile-chat');
});
