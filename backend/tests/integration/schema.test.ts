import { beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool.js';
import { generateApiKey, hashApiKey } from '../../src/modules/auth/apiKey.crypto.js';
import {
  addToTeam,
  createDocument,
  createDocumentWithContent,
  createFixtures,
  createTeam,
  createUser,
  resetDatabase,
  vectorLiteral,
} from './fixtures.js';

const query = (text: string, params?: unknown[]) => getPool().query(text, params);

/** Integrity errors must come from PostgreSQL itself, identified by their SQLSTATE code. */
const FK_VIOLATION = '23503';
const NOT_NULL_VIOLATION = '23502';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

async function insertKey(
  teamId: string,
  userId: string,
  keyHash = hashApiKey(generateApiKey().key),
) {
  return query(
    `INSERT INTO api_keys (team_id, user_id, name, key_prefix, key_hash)
     VALUES ($1, $2, 'k', 'ska_AbCd1234', $3)`,
    [teamId, userId, keyHash],
  );
}

describe('database schema', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  describe('tables and indexes', () => {
    it('creates all required tables', async () => {
      const { rows } = await query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' ORDER BY table_name`,
      );
      const tables = rows.map((r) => r.table_name);

      expect(tables).toEqual(
        expect.arrayContaining([
          'api_keys',
          'audit_logs',
          'chunk_embeddings',
          'document_chunks',
          'document_sections',
          'document_teams',
          'document_versions',
          'documents',
          'schema_migrations',
          'teams',
          'user_teams',
          'users',
        ]),
      );
    });

    it('creates the indexes that the permission and retrieval paths rely on', async () => {
      const { rows } = await query(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
      );
      const defs = new Map(rows.map((r) => [r.indexname as string, r.indexdef as string]));

      expect(defs.get('document_teams_team_id_idx')).toBeDefined();
      expect(defs.get('api_keys_key_hash_key')).toMatch(/UNIQUE/);
      expect(defs.get('users_email_lower_key')).toMatch(/lower/);
      expect(defs.get('document_chunks_tsv_idx')).toMatch(/gin/i);
      expect(defs.get('chunk_embeddings_embedding_hnsw_idx')).toMatch(/hnsw.*vector_cosine_ops/i);
      expect(defs.get('audit_logs_team_time_idx')).toBeDefined();
    });
  });

  describe('API keys', () => {
    it('requires a team (team_id is NOT NULL)', async () => {
      const userId = await createUser('a@test.example');

      await expect(
        query(
          `INSERT INTO api_keys (team_id, user_id, name, key_prefix, key_hash)
           VALUES (NULL, $1, 'k', 'ska_AbCd1234', $2)`,
          [userId, hashApiKey('x')],
        ),
      ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
    });

    it('requires the key owner to be a member of the key team', async () => {
      const teamId = await createTeam('hr');
      const userId = await createUser('outsider@test.example'); // not added to the team

      await expect(insertKey(teamId, userId)).rejects.toMatchObject({ code: FK_VIOLATION });
    });

    it('rejects duplicate key hashes', async () => {
      const teamId = await createTeam('hr');
      const userId = await createUser('a@test.example');
      await addToTeam(userId, teamId);
      const hash = hashApiKey('same-key');

      await insertKey(teamId, userId, hash);
      await expect(insertKey(teamId, userId, hash)).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('rejects anything that is not a 64-character hex hash (e.g. a raw key)', async () => {
      const teamId = await createTeam('hr');
      const userId = await createUser('a@test.example');
      await addToTeam(userId, teamId);

      await expect(insertKey(teamId, userId, generateApiKey().key)).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
    });

    it('deletes a key when its owner leaves the team', async () => {
      const fx = await createFixtures();

      await query('DELETE FROM user_teams WHERE user_id = $1', [fx.users.hrUser.id]);

      const { rows } = await query('SELECT 1 FROM api_keys WHERE user_id = $1', [
        fx.users.hrUser.id,
      ]);
      expect(rows).toHaveLength(0);
    });

    it('keeps audit history after a key is deleted (ON DELETE SET NULL)', async () => {
      const fx = await createFixtures();
      const { rows } = await query('SELECT id FROM api_keys LIMIT 1');
      const keyId = rows[0]!.id;
      await query(
        `INSERT INTO audit_logs (action, outcome, api_key_id) VALUES ('t.e', 'success', $1)`,
        [keyId],
      );

      await query('DELETE FROM api_keys WHERE id = $1', [keyId]);

      const audit = await query(`SELECT api_key_id FROM audit_logs WHERE action = 't.e'`);
      expect(audit.rows).toEqual([{ api_key_id: null }]);
      expect(fx.teams.hr.id).toBeDefined();
    });
  });

  describe('documents and versions', () => {
    it('defaults new documents to restricted (fail closed)', async () => {
      const { rows } = await query(
        `INSERT INTO documents (slug, title) VALUES ('a-doc', 'A Doc') RETURNING visibility, status`,
      );

      expect(rows[0]).toEqual({ visibility: 'restricted', status: 'pending' });
    });

    it('rejects invalid visibility values', async () => {
      await expect(
        query(`INSERT INTO documents (slug, title, visibility) VALUES ('x', 'X', 'public')`),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    });

    it('allows only one row per (document, version number) and per (document, content hash)', async () => {
      const documentId = await createDocument({ slug: 'doc', title: 'Doc', visibility: 'company' });
      const insert = (version: number, hash: string) =>
        query(
          `INSERT INTO document_versions (document_id, version_number, source_filename, content_hash)
           VALUES ($1, $2, 'f.pdf', $3)`,
          [documentId, version, hash],
        );

      await insert(1, 'a'.repeat(64));
      await expect(insert(1, 'b'.repeat(64))).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
      await expect(insert(2, 'a'.repeat(64))).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
      await expect(insert(2, 'b'.repeat(64))).resolves.toBeDefined();
    });

    it("requires a document's current version to belong to that same document", async () => {
      const first = await createDocumentWithContent('first');
      const second = await createDocumentWithContent('second');

      await expect(
        query('UPDATE documents SET current_version_id = $1 WHERE id = $2', [
          second.versionId,
          first.documentId,
        ]),
      ).rejects.toMatchObject({ code: FK_VIOLATION });

      await expect(
        query('UPDATE documents SET current_version_id = $1 WHERE id = $2', [
          first.versionId,
          first.documentId,
        ]),
      ).resolves.toBeDefined();
    });

    it('clears only current_version_id (not the document) when that version is deleted', async () => {
      const { documentId, versionId } = await createDocumentWithContent('doc');
      await query('UPDATE documents SET current_version_id = $1 WHERE id = $2', [
        versionId,
        documentId,
      ]);

      await query('DELETE FROM document_versions WHERE id = $1', [versionId]);

      const { rows } = await query('SELECT id, current_version_id FROM documents WHERE id = $1', [
        documentId,
      ]);
      expect(rows).toEqual([{ id: documentId, current_version_id: null }]);
    });
  });

  describe('sections, chunks and embeddings', () => {
    it('stores chunks with a full-text vector generated from the content', async () => {
      const { chunkId } = await createDocumentWithContent('doc');

      const { rows } = await query(
        `SELECT 1 FROM document_chunks WHERE id = $1 AND tsv @@ plainto_tsquery('english', 'expense claims')`,
        [chunkId],
      );
      expect(rows).toHaveLength(1);
    });

    it('rejects a chunk whose document_id does not match its version', async () => {
      const a = await createDocumentWithContent('doc-a');
      const b = await createDocumentWithContent('doc-b');

      await expect(
        query(
          `INSERT INTO document_chunks (document_id, version_id, ordinal, content)
           VALUES ($1, $2, 99, 'mismatched')`,
          [b.documentId, a.versionId],
        ),
      ).rejects.toMatchObject({ code: FK_VIOLATION });
    });

    it('rejects a chunk that points at a section of a different version', async () => {
      const a = await createDocumentWithContent('doc-a');
      const b = await createDocumentWithContent('doc-b');

      await expect(
        query(
          `INSERT INTO document_chunks (document_id, version_id, section_id, ordinal, content)
           VALUES ($1, $2, $3, 99, 'wrong section')`,
          [a.documentId, a.versionId, b.sectionId],
        ),
      ).rejects.toMatchObject({ code: FK_VIOLATION });
    });

    it('accepts 768-dimension embeddings and rejects any other size', async () => {
      const { chunkId } = await createDocumentWithContent('doc');

      await expect(
        query(
          `INSERT INTO chunk_embeddings (chunk_id, model, embedding) VALUES ($1, 'other', $2)`,
          [chunkId, vectorLiteral(3, 0.1)],
        ),
      ).rejects.toThrow(/expected 768 dimensions/);

      await expect(
        query(
          `INSERT INTO chunk_embeddings (chunk_id, model, embedding) VALUES ($1, 'other', $2)`,
          [chunkId, vectorLiteral(768, 0.1)],
        ),
      ).resolves.toBeDefined();
    });

    it('answers nearest-neighbour queries with cosine distance', async () => {
      const near = await createDocumentWithContent('near'); // embedding: all 0.5
      const far = await createDocumentWithContent('far');
      const orthogonal = `[${Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)).join(',')}]`;
      await query(`UPDATE chunk_embeddings SET embedding = $1 WHERE chunk_id = $2`, [
        orthogonal,
        far.chunkId,
      ]);

      const { rows } = await query(
        `SELECT chunk_id FROM chunk_embeddings ORDER BY embedding <=> $1 LIMIT 2`,
        [vectorLiteral(768, 0.4)],
      );
      expect(rows.map((r) => r.chunk_id)).toEqual([near.chunkId, far.chunkId]);
    });

    it('cascades deletes from a document through versions, sections, chunks and embeddings', async () => {
      const { documentId } = await createDocumentWithContent('doc');

      await query('DELETE FROM documents WHERE id = $1', [documentId]);

      for (const table of [
        'document_versions',
        'document_sections',
        'document_chunks',
        'chunk_embeddings',
      ]) {
        const { rows } = await query(`SELECT 1 FROM ${table}`);
        expect(rows, table).toHaveLength(0);
      }
    });
  });

  describe('teams and users', () => {
    it('enforces unique, well-formed team slugs and case-insensitive unique e-mails', async () => {
      await createTeam('hr');
      await expect(createTeam('hr')).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
      await expect(createTeam('Not A Slug')).rejects.toMatchObject({ code: CHECK_VIOLATION });

      await createUser('Someone@Test.Example');
      await expect(createUser('someone@test.example')).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('only allows the roles admin and member', async () => {
      await expect(
        query(
          `INSERT INTO users (email, display_name, role) VALUES ('r@test.example', 'R', 'root')`,
        ),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    });
  });
});
