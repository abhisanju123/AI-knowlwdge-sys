import { parseArgs } from 'node:util';
import { closePool } from '../db/pool.js';
import { issueApiKey } from '../modules/auth/apiKey.service.js';
import { AppError } from '../shared/errors/AppError.js';

const USAGE = `Usage: npm run apikey:create -- --team <team-slug> --user <email> --name <label> [--expires-days <n>]

  --team          slug of the team the key is bound to (e.g. finance)
  --user          e-mail of an active member of that team
  --name          human label for the key (e.g. "payroll-bot")
  --expires-days  optional lifetime in days (default: never expires)
`;

/**
 * `npm run apikey:create` - the only way to mint a key. The secret is printed once to the
 * terminal; only its hash is stored, so it can never be shown again.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      team: { type: 'string' },
      user: { type: 'string' },
      name: { type: 'string' },
      'expires-days': { type: 'string' },
    },
  });

  if (!values.team || !values.user || !values.name) {
    process.stderr.write(USAGE);
    process.exitCode = 2;
    return;
  }

  let expiresAt: Date | null = null;
  if (values['expires-days'] !== undefined) {
    const days = Number(values['expires-days']);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      process.stderr.write('--expires-days must be a whole number between 1 and 3650\n');
      process.exitCode = 2;
      return;
    }
    expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  const issued = await issueApiKey({
    teamSlug: values.team,
    userEmail: values.user,
    name: values.name,
    expiresAt,
  });

  process.stderr.write(
    `Created API key ${issued.id} for team "${values.team}". Copy it now; it cannot be shown again:\n`,
  );
  process.stdout.write(`${issued.key}\n`);
}

main()
  .catch((err: unknown) => {
    // Business errors (unknown team, not a member, ...) are user-facing; others are bugs.
    process.stderr.write(
      err instanceof AppError ? `Error: ${err.message}\n` : `Unexpected error: ${String(err)}\n`,
    );
    process.exitCode = 1;
  })
  .finally(() => closePool());
