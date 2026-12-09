import { readFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Embedder } from '../../ai/embeddings/embedder.js';
import { getPool } from '../../db/pool.js';
import { AppError, ConflictError } from '../../shared/errors/AppError.js';
import type { Principal } from '../auth/auth.types.js';
import { addDocumentVersion, createDocument } from './ingestion.service.js';
import { buildDocumentSlug } from './metadata.js';

const manifestSchema = z.array(
  z.object({
    file: z.string().min(1),
    title: z.string().min(1),
    slug: z.string().min(1),
    category: z.enum(['policy', 'handbook', 'runbook', 'finance', 'other']),
    visibility: z.enum(['company', 'restricted']),
    ownerTeam: z.string().min(1),
    sharedWith: z.array(z.string()).default([]),
    effectiveDate: z.string().optional(),
  }),
);

export type ManifestOutcome = 'created' | 'new_version' | 'unchanged' | 'failed';

export interface ManifestResult {
  file: string;
  outcome: ManifestOutcome;
  slug?: string;
  versionNumber?: number;
  chunks?: number;
  error?: string;
}

/** Placeholder for the (non-existent) API key: CLI ingestion runs as a team admin, not via a key. */
const CLI_API_KEY_ID = 'cli';

/** The CLI acts as an active admin of the owner team (the same rule the API enforces). */
async function findTeamAdmin(teamSlug: string): Promise<Principal | null> {
  const { rows } = await getPool().query<{ userId: string; teamId: string }>(
    `SELECT u.id AS "userId", t.id AS "teamId"
       FROM teams t
       JOIN user_teams ut ON ut.team_id = t.id
       JOIN users u ON u.id = ut.user_id
      WHERE t.slug = $1 AND u.role = 'admin' AND u.is_active
      ORDER BY u.created_at
      LIMIT 1`,
    [teamSlug],
  );
  const row = rows[0];
  return row
    ? { apiKeyId: CLI_API_KEY_ID, userId: row.userId, role: 'admin', teamId: row.teamId, teamSlug }
    : null;
}

async function findOwnedDocumentId(teamId: string, slug: string): Promise<string | null> {
  const { rows } = await getPool().query<{ id: string }>(
    'SELECT id FROM documents WHERE slug = $1 AND owner_team_id = $2',
    [slug, teamId],
  );
  return rows[0]?.id ?? null;
}

/**
 * Ingests every document listed in `<dir>/manifest.json`. Idempotent: an unchanged file is
 * skipped (same hash), a changed file becomes a new version of the existing document.
 */
export async function ingestManifest(options: {
  dir: string;
  embedder?: Embedder;
}): Promise<ManifestResult[]> {
  const root = resolve(options.dir);
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')),
  );
  const results: ManifestResult[] = [];

  for (const entry of manifest) {
    const path = resolve(root, entry.file);
    try {
      // Manifest entries must stay inside the documents folder.
      if (!path.startsWith(root + sep)) throw new Error('File path escapes the documents folder');

      const principal = await findTeamAdmin(entry.ownerTeam);
      if (!principal)
        throw new Error(`No active admin found for team "${entry.ownerTeam}" (run db:seed)`);

      const file = { buffer: await readFile(path), originalName: basename(path) };
      const audit = { userId: principal.userId, teamId: principal.teamId };
      const deps = { audit, ...(options.embedder ? { embedder: options.embedder } : {}) };

      const slug = buildDocumentSlug(principal.teamSlug, entry.slug);
      const existingId = await findOwnedDocumentId(principal.teamId, slug);

      if (existingId) {
        const result = await addDocumentVersion(
          { principal, documentId: existingId, file, effectiveDate: entry.effectiveDate },
          deps,
        );
        results.push({
          file: entry.file,
          outcome: 'new_version',
          slug,
          versionNumber: result.version.versionNumber,
          chunks: result.stats.chunks,
        });
      } else {
        const result = await createDocument(
          {
            principal,
            file,
            title: entry.title,
            slug: entry.slug,
            category: entry.category,
            visibility: entry.visibility,
            sharedWith: entry.sharedWith,
            effectiveDate: entry.effectiveDate,
          },
          deps,
        );
        results.push({
          file: entry.file,
          outcome: 'created',
          slug: result.document.slug,
          versionNumber: 1,
          chunks: result.stats.chunks,
        });
      }
    } catch (err) {
      if (err instanceof ConflictError && err.code === 'DUPLICATE_DOCUMENT') {
        results.push({ file: entry.file, outcome: 'unchanged' });
      } else {
        results.push({
          file: entry.file,
          outcome: 'failed',
          error: err instanceof AppError ? err.message : String(err),
        });
      }
    }
  }
  return results;
}
