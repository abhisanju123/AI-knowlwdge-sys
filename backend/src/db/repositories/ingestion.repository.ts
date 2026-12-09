import type { QueryResult, QueryResultRow } from 'pg';
import { accessibleDocumentPredicate } from './documentAccess.js';

/** Anything that can run a query: the pool, or a client inside a transaction. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

const SECTION_BATCH = 200;
const CHUNK_BATCH = 200;
const EMBEDDING_BATCH = 100;

export type DocumentCategory = 'policy' | 'handbook' | 'runbook' | 'finance' | 'other';
export type DocumentVisibility = 'company' | 'restricted';

export type LockedDocument = {
  id: string;
  slug: string;
  title: string;
  ownerTeamId: string | null;
  currentVersionId: string | null;
};

/** Looks up teams by slug (unknown slugs are simply absent from the result). */
export async function findTeamsBySlugs(
  db: Queryable,
  slugs: string[],
): Promise<{ id: string; slug: string }[]> {
  if (slugs.length === 0) return [];
  const { rows } = await db.query<{ id: string; slug: string }>(
    'SELECT id, slug FROM teams WHERE slug = ANY($1::text[])',
    [slugs],
  );
  return rows;
}

/**
 * Finds an existing version with the same file hash among documents the team may already
 * read. Documents the team cannot read are ignored, so a duplicate error can never reveal
 * that a confidential document exists.
 */
export async function findDuplicateAmongAccessible(
  db: Queryable,
  teamId: string,
  contentHash: string,
): Promise<{ documentId: string; versionNumber: number } | null> {
  const { rows } = await db.query<{ documentId: string; versionNumber: number }>(
    `SELECT d.id AS "documentId", v.version_number AS "versionNumber"
       FROM document_versions v
       JOIN documents d ON d.id = v.document_id
      WHERE v.content_hash = $2 AND ${accessibleDocumentPredicate('$1')}
      ORDER BY v.created_at
      LIMIT 1`,
    [teamId, contentHash],
  );
  return rows[0] ?? null;
}

export async function findVersionByHash(
  db: Queryable,
  documentId: string,
  contentHash: string,
): Promise<{ versionNumber: number } | null> {
  const { rows } = await db.query<{ versionNumber: number }>(
    `SELECT version_number AS "versionNumber"
       FROM document_versions WHERE document_id = $1 AND content_hash = $2`,
    [documentId, contentHash],
  );
  return rows[0] ?? null;
}

export async function insertDocument(
  db: Queryable,
  input: {
    slug: string;
    title: string;
    category: DocumentCategory;
    visibility: DocumentVisibility;
    ownerTeamId: string;
    createdBy: string;
  },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO documents (slug, title, category, visibility, status, owner_team_id, created_by)
     VALUES ($1, $2, $3, $4, 'processing', $5, $6)
     RETURNING id`,
    [input.slug, input.title, input.category, input.visibility, input.ownerTeamId, input.createdBy],
  );
  return rows[0]?.id ?? '';
}

/** Locks the document row so concurrent uploads of new versions are serialised. */
export async function lockDocument(
  db: Queryable,
  documentId: string,
): Promise<LockedDocument | null> {
  const { rows } = await db.query<LockedDocument>(
    `SELECT id, slug, title,
            owner_team_id      AS "ownerTeamId",
            current_version_id AS "currentVersionId"
       FROM documents WHERE id = $1 FOR UPDATE`,
    [documentId],
  );
  return rows[0] ?? null;
}

export async function nextVersionNumber(db: Queryable, documentId: string): Promise<number> {
  const { rows } = await db.query<{ next: number }>(
    'SELECT COALESCE(MAX(version_number), 0) + 1 AS "next" FROM document_versions WHERE document_id = $1',
    [documentId],
  );
  return Number(rows[0]?.next ?? 1);
}

export async function insertVersion(
  db: Queryable,
  input: {
    documentId: string;
    versionNumber: number;
    sourceFilename: string;
    mimeType: string;
    fileSizeBytes: number;
    contentHash: string;
    effectiveDate: string | null;
    changeNote: string | null;
    pageCount: number | null;
    createdBy: string;
  },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO document_versions
       (document_id, version_number, source_filename, mime_type, file_size_bytes, content_hash,
        status, effective_date, change_note, page_count, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'processing', $7, $8, $9, $10)
     RETURNING id`,
    [
      input.documentId,
      input.versionNumber,
      input.sourceFilename,
      input.mimeType,
      input.fileSizeBytes,
      input.contentHash,
      input.effectiveDate,
      input.changeNote,
      input.pageCount,
      input.createdBy,
    ],
  );
  return rows[0]?.id ?? '';
}

/** Replaces the access list of a restricted document. */
export async function replaceDocumentTeams(
  db: Queryable,
  documentId: string,
  teamIds: string[],
  grantedBy: string,
): Promise<void> {
  await db.query('DELETE FROM document_teams WHERE document_id = $1', [documentId]);
  if (teamIds.length === 0) return;
  await db.query(
    `INSERT INTO document_teams (document_id, team_id, granted_by)
     SELECT $1, t, $3 FROM unnest($2::uuid[]) AS t`,
    [documentId, teamIds, grantedBy],
  );
}

export type SectionRow = {
  id: string;
  parentId: string | null;
  ordinal: number;
  level: number;
  heading: string;
  sectionPath: string;
  pageStart: number | null;
  pageEnd: number | null;
};

export type ChunkRow = {
  id: string;
  sectionId: string;
  ordinal: number;
  content: string;
  tokenCount: number;
  pageStart: number | null;
};

/** Multi-row insert helper: builds "($1,$2,..),($n,..)" placeholders for `rows`. */
function placeholders(rowCount: number, columns: number, casts: string[] = []): string {
  return Array.from({ length: rowCount }, (_, row) => {
    const cells = Array.from(
      { length: columns },
      (_, col) => `$${row * columns + col + 1}${casts[col] ?? ''}`,
    );
    return `(${cells.join(',')})`;
  }).join(',');
}

/** Sections must be inserted parents-first; drafts are already in document order. */
export async function insertSections(
  db: Queryable,
  versionId: string,
  sections: SectionRow[],
): Promise<void> {
  // Parents precede children in document order, so the self-referencing FK is satisfied
  // even when a batch contains both.
  for (let start = 0; start < sections.length; start += SECTION_BATCH) {
    const batch = sections.slice(start, start + SECTION_BATCH);
    await db.query(
      `INSERT INTO document_sections
         (id, version_id, parent_id, ordinal, level, heading, section_path, page_start, page_end)
       VALUES ${placeholders(batch.length, 9)}`,
      batch.flatMap((s) => [
        s.id,
        versionId,
        s.parentId,
        s.ordinal,
        s.level,
        s.heading,
        s.sectionPath,
        s.pageStart,
        s.pageEnd,
      ]),
    );
  }
}

export async function insertChunks(
  db: Queryable,
  documentId: string,
  versionId: string,
  chunks: ChunkRow[],
): Promise<void> {
  for (let start = 0; start < chunks.length; start += CHUNK_BATCH) {
    const batch = chunks.slice(start, start + CHUNK_BATCH);
    await db.query(
      `INSERT INTO document_chunks
         (id, document_id, version_id, section_id, ordinal, content, token_count, page_start)
       VALUES ${placeholders(batch.length, 8)}`,
      batch.flatMap((c) => [
        c.id,
        documentId,
        versionId,
        c.sectionId,
        c.ordinal,
        c.content,
        c.tokenCount,
        c.pageStart,
      ]),
    );
  }
}

export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(',')}]`;
}

export async function insertEmbeddings(
  db: Queryable,
  model: string,
  rows: { chunkId: string; vector: number[] }[],
): Promise<void> {
  for (let start = 0; start < rows.length; start += EMBEDDING_BATCH) {
    const batch = rows.slice(start, start + EMBEDDING_BATCH);
    await db.query(
      `INSERT INTO chunk_embeddings (chunk_id, model, embedding)
       VALUES ${placeholders(batch.length, 3, ['', '', '::vector'])}`,
      batch.flatMap((r) => [r.chunkId, model, toVectorLiteral(r.vector)]),
    );
  }
}

/**
 * Removes vectors of every version except `keepVersionId`, so retrieval can only ever see
 * the current content. The old text and section structure stay as version history.
 */
export async function deleteSupersededEmbeddings(
  db: Queryable,
  documentId: string,
  keepVersionId: string,
): Promise<void> {
  await db.query(
    `DELETE FROM chunk_embeddings
      WHERE chunk_id IN (SELECT id FROM document_chunks
                          WHERE document_id = $1 AND version_id <> $2)`,
    [documentId, keepVersionId],
  );
}

/** Marks a version ready and makes it the document's current (searchable) version. */
export async function activateVersion(
  db: Queryable,
  input: {
    documentId: string;
    versionId: string;
    sectionCount: number;
    chunkCount: number;
  },
): Promise<void> {
  await db.query(
    `UPDATE document_versions
        SET status = 'ready', section_count = $2, chunk_count = $3
      WHERE id = $1`,
    [input.versionId, input.sectionCount, input.chunkCount],
  );
  await db.query(`UPDATE documents SET current_version_id = $2, status = 'ready' WHERE id = $1`, [
    input.documentId,
    input.versionId,
  ]);
}
