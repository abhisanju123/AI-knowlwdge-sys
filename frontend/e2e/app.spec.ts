import { expect, test, type APIRequestContext } from '@playwright/test';
import { ask, keyFor, signIn } from './helpers.js';

/**
 * End-to-end tests: a real browser, the real frontend, backend and database, with the company
 * dataset ingested. Only the language model is a deterministic stand-in (see stack.ts), so these
 * tests check what the application controls: who may see what, citations, and every screen.
 */

const LEAVE_QUESTION = 'How many days of annual leave do employees get?';
const BAND_QUESTION = 'What is the salary range for Band C?';

const auth = (role: Parameters<typeof keyFor>[0]) => ({
  Authorization: `Bearer ${keyFor(role)}`,
});

async function documentId(request: APIRequestContext, slug: string): Promise<string> {
  const response = await request.get('/api/v1/documents?limit=50', {
    headers: auth('hrMember'),
  });
  const { documents } = (await response.json()) as { documents: { id: string; slug: string }[] };
  const found = documents.find((document) => document.slug === slug);
  if (!found) throw new Error(`Document ${slug} not found for the HR member`);
  return found.id;
}

test.describe('sign in', () => {
  test('rejects an invalid key', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('API key').fill('ska_not-a-real-key');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('That API key was not accepted.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('sends a visitor without a session to the login page', async ({ page }) => {
    await page.goto('/documents');

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('signs in, keeps the session across a reload and signs out', async ({ page }) => {
    await signIn(page, 'hrMember');
    await expect(page.getByRole('navigation', { name: 'Main' })).toContainText('Documents');

    await page.reload();
    await expect(page.getByLabel('Your question')).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/chat');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('chat', () => {
  test('answers with the document and section it comes from, and opens the section', async ({
    page,
  }) => {
    await signIn(page, 'hrMember');
    await expect(page.getByText(/ask about your company's documents/i)).toBeVisible();

    await ask(page, LEAVE_QUESTION);

    const answer = page.getByTestId('message-assistant');
    await expect(answer).toContainText('24 days');
    const citation = page.getByTestId('citation').first();
    await expect(citation).toContainText('Leave Policy');
    await expect(citation).toContainText('Annual Leave');

    await citation.getByRole('button', { name: 'Open section' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Full-time employees receive 24 days');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('says "I don\'t know" when no document answers', async ({ page }) => {
    await signIn(page, 'hrMember');

    await ask(page, "What is the company's policy on pets in the office?");

    await expect(page.getByTestId('message-assistant')).toContainText("I don't know");
    await expect(page.getByTestId('citation')).toHaveCount(0);
  });

  test('keeps the history: reopen and delete a conversation', async ({ page }) => {
    await signIn(page, 'hrMember');
    await ask(page, 'How long does HR have to complete an investigation?');
    await expect(page.getByTestId('message-assistant')).toBeVisible();

    const history = page.getByRole('navigation', { name: 'Conversation history' });
    await expect(history).toContainText('How long does HR have to complete');

    await page.reload();
    await history.getByText('How long does HR have to complete').click();
    await expect(page.getByTestId('message-user')).toContainText('investigation');
    await expect(page.getByTestId('message-assistant')).toBeVisible();

    await history
      .getByRole('button', { name: /delete conversation: how long does hr have/i })
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete conversation' }).click();
    await expect(history.getByText('How long does HR have to complete')).toHaveCount(0);
    await expect(page).toHaveURL(/\/chat$/);
  });
});

test.describe('team isolation', () => {
  test('HR can answer a salary question that Finance cannot', async ({ browser }) => {
    const hr = await (await browser.newContext()).newPage();
    await signIn(hr, 'hrMember');
    await ask(hr, BAND_QUESTION);
    await expect(hr.getByTestId('message-assistant')).toContainText('90,000');
    await expect(hr.getByTestId('citation').first()).toContainText('Salary Bands and Compensation');

    const finance = await (await browser.newContext()).newPage();
    await signIn(finance, 'financeMember');
    await ask(finance, BAND_QUESTION);
    await expect(finance.getByTestId('message-assistant')).toContainText("I don't know");
    await expect(finance.locator('body')).not.toContainText('90,000');
    await expect(finance.locator('body')).not.toContainText('Salary Bands');
  });

  test('Finance does not see HR documents, and a direct link reveals nothing', async ({
    page,
    request,
  }) => {
    const hrSalaryId = await documentId(request, 'hr-salary-bands');
    await signIn(page, 'financeMember');

    await page.getByRole('navigation', { name: 'Main' }).getByText('Documents').click();
    await expect(page.getByRole('link', { name: 'Travel and Expense Policy' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Code of Conduct' })).toBeVisible();
    await expect(page.getByText('Salary Bands and Compensation')).toHaveCount(0);
    await expect(page.getByText('Leave Policy')).toHaveCount(0);

    await page.goto(`/documents/${hrSalaryId}`);
    await expect(page.getByText('Document unavailable')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Salary Bands');

    // A forged id and a real restricted id get the very same answer from the API.
    const restricted = await request.get(`/api/v1/documents/${hrSalaryId}`, {
      headers: auth('financeMember'),
    });
    const missing = await request.get('/api/v1/documents/00000000-0000-4000-8000-000000000000', {
      headers: auth('financeMember'),
    });
    expect(restricted.status()).toBe(404);
    expect(missing.status()).toBe(404);
    const strip = (body: { error: { requestId?: string } }) => ({
      ...body,
      error: { ...body.error, requestId: undefined },
    });
    expect(strip(await restricted.json())).toEqual(strip(await missing.json()));
  });

  test('a team cannot widen its access by sending a team', async ({ request }) => {
    const response = await request.get('/api/v1/documents?team=hr&teamSlug=hr&limit=50', {
      headers: { ...auth('financeMember'), 'X-Team': 'hr' },
    });
    const { documents } = (await response.json()) as { documents: { slug: string }[] };

    expect(response.ok()).toBe(true);
    expect(documents.some((document) => document.slug.startsWith('hr-'))).toBe(false);
  });
});

test.describe('roles and administration', () => {
  test('a member sees no admin pages and is refused when opening one', async ({ page }) => {
    await signIn(page, 'hrMember');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).not.toContainText('Users');
    await expect(nav).not.toContainText('Audit logs');

    await page.goto('/audit-logs');
    await expect(page.getByText("You don't have access to this page")).toBeVisible();

    await page.goto('/documents/new');
    await expect(page.getByText(/only administrators can upload/i)).toBeVisible();
  });

  test('an admin manages users and reads the audit log, which never holds question text', async ({
    browser,
  }) => {
    const secretQuestion = 'What is the zebra-quartz-7731 escalation contact?';
    const member = await (await browser.newContext()).newPage();
    await signIn(member, 'hrMember');
    await ask(member, secretQuestion);
    await expect(member.getByTestId('message-assistant')).toBeVisible();

    const admin = await (await browser.newContext()).newPage();
    await signIn(admin, 'hrAdmin');
    const nav = admin.getByRole('navigation', { name: 'Main' });

    await nav.getByText('Users').click();
    const users = admin.getByRole('table', { name: 'Users' });
    await expect(users).toContainText('HR User');
    await expect(users).toContainText('HR Admin');
    await expect(users).not.toContainText('Finance User');
    const ownRow = users.getByRole('row').filter({ hasText: 'HR Admin' });
    await expect(ownRow.getByRole('button', { name: 'Deactivate' })).toBeDisabled();

    await nav.getByText('Teams').click();
    for (const team of ['HR', 'Finance', 'Engineering', 'General']) {
      await expect(admin.getByRole('list', { name: 'Teams' })).toContainText(team);
    }

    await nav.getByText('Audit logs').click();
    const log = admin.getByRole('table', { name: 'Audit log' });
    await expect(log).toContainText('agent.question');
    await expect(log).toContainText('success');
    await expect(log.getByText(/#[0-9a-f]{8} · \d+ chars/).first()).toBeVisible();
    await expect(admin.locator('body')).not.toContainText('zebra-quartz');
    await expect(admin.locator('body')).not.toContainText(keyFor('hrMember'));
  });

  test('an admin cannot manage a document owned by another team', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await page.getByRole('navigation', { name: 'Main' }).getByText('Documents').click();

    await page.getByRole('link', { name: 'Code of Conduct' }).click();
    await expect(page.getByRole('heading', { name: 'Code of Conduct' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
    await expect(page.getByText('Versions')).toHaveCount(0);
  });
});

test.describe('documents', () => {
  test('an admin uploads a document, asks about it and deletes it', async ({ page }) => {
    const text = [
      '# Quartz Protocol',
      '',
      '## Cooling Period',
      '',
      'The quartz protocol requires a 48 hour cooling period before any change is released.',
    ].join('\n');

    await signIn(page, 'hrAdmin');
    await page.goto('/documents/new');
    await page.getByLabel('Document file').setInputFiles({
      name: 'quartz-protocol.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(text),
    });
    await page.getByRole('button', { name: 'Upload and index' }).click();
    await expect(page.getByText(/uploaded and indexed/)).toBeVisible();

    await page.getByRole('link', { name: 'View document' }).click();
    await expect(page.getByRole('heading', { name: 'Quartz Protocol' })).toBeVisible();
    await expect(page.getByLabel('Sections').getByText('Cooling Period')).toBeVisible();

    await page.getByRole('navigation', { name: 'Main' }).getByText('Chat').click();
    await ask(page, 'What does the quartz protocol require for cooling period?');
    await expect(page.getByTestId('message-assistant')).toContainText('48 hour');
    await expect(page.getByTestId('citation').first()).toContainText('Quartz Protocol');

    await page.getByRole('navigation', { name: 'Main' }).getByText('Documents').click();
    await page.getByRole('link', { name: 'Quartz Protocol' }).click();
    await page.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete document' }).click();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(page.getByRole('link', { name: 'Quartz Protocol' })).toHaveCount(0);
  });

  test('refuses an unsupported file type before and after the server check', async ({ page }) => {
    await signIn(page, 'hrAdmin');
    await page.goto('/documents/new');

    await page.getByLabel('Document file').setInputFiles({
      name: 'run.exe',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('MZ not a document'),
    });
    await expect(
      page.getByRole('alert').filter({ hasText: /unsupported file type/i }),
    ).toBeVisible();

    // A file whose name is fine but whose content is not what it claims is refused by the server.
    await page.getByLabel('Document file').setInputFiles({
      name: 'fake.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('this is plain text, not a PDF'),
    });
    await page.getByRole('button', { name: 'Upload and index' }).click();
    await expect(page.getByText('Upload failed')).toBeVisible();
    await expect(page.getByText(/uploaded and indexed/)).toHaveCount(0);
  });
});

test.describe('settings', () => {
  test('shows the account, switches the theme and reports the system status', async ({ page }) => {
    await signIn(page, 'financeAdmin');
    await page.getByRole('navigation', { name: 'Main' }).getByText('Settings').click();

    await expect(page.getByText('finance', { exact: true }).first()).toBeVisible();
    await page.getByRole('radio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('radio', { name: 'Light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await expect(page.getByText('PostgreSQL')).toBeVisible();
    await expect(page.getByText('Ollama', { exact: true })).toBeVisible();
  });
});
