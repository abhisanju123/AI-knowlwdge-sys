import type { Page } from '../../shared/pagination.js';
import { getPool } from '../pool.js';
import { accessibleDocumentPredicate } from './documentAccess.js';

export type DocumentSummary = {
  id: string;
  slug: string;
  title: string;
  category: string;
  visibility: 'company' | 'restricted';
  status: string;
  currentVersion: number | null;
  /** ISO date (YYYY-MM-DD) the current version takes effect. */
  effectiveDate: string | null;
  /** When the current version was uploaded. */
  uploadedAt: Date | null;
  /** Slug of the team that owns (manages) the document. */
  ownerTeam: string | null;
  updatedAt: Date;
};

const SELECT_SUMMARY = `
  SELECT d.id                 AS "id",
         d.slug               AS "slug",
         d.title              AS "title",
         d.category           AS "category",
         d.visibility         AS "visibility",
         d.status             AS "status",
         v.version_number     AS "currentVersion",
         to_char(v.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
         v.created_at         AS "uploadedAt",
         ot.slug              AS "ownerTeam",
         d.updated_at         AS "updatedAt"
    FROM documents d
    LEFT JOIN document_versions v ON v.id = d.current_version_id
    LEFT JOIN teams ot ON ot.id = d.owner_team_id`;

export interface ListFilter {
  category?: string | undefined;
  limit: number;
  offset: number;
}

/**
 * One page of the documents the given team may read (company-wide plus those shared with the
 * team). `total` counts all matching documents, not just this page.
 */
export async function listAccessibleDocuments(
  teamId: string,
  filter: ListFilter,
): Promise<Page<DocumentSummary>> {
  const category = filter.category ?? null;
  const [list, count] = await Promise.all([
    getPool().query<DocumentSummary>(
      `${SELECT_SUMMARY}
        WHERE ${accessibleDocumentPredicate('$1')} AND ($2::text IS NULL OR d.category = $2)
        ORDER BY d.title, d.id
        LIMIT $3 OFFSET $4`,
      [teamId, category, filter.limit, filter.offset],
    ),
    getPool().query<{ total: string }>(
      `SELECT count(*) AS "total" FROM documents d
        WHERE ${accessibleDocumentPredicate('$1')} AND ($2::text IS NULL OR d.category = $2)`,
      [teamId, category],
    ),
  ]);
  return { items: list.rows, total: Number(count.rows[0]?.total ?? 0) };
}

/** A document the assistant can cite: ready, with a current version. */
export type SourceSummary = {
  id: string;
  slug: string;
  name: string;
  category: string;
  version: number;
  effectiveDate: string | null;
  ownerTeam: string | null;
  sectionCount: number;
  updatedAt: Date;
};

/**
 * One page of the sources the given team's questions can be answered from: documents the
 * team may read that are fully ingested (the same rule retrieval applies).
 */
export async function listAccessibleSources(
  teamId: string,
  filter: ListFilter,
): Promise<Page<SourceSummary>> {
  const category = filter.category ?? null;
  const where = `d.status = 'ready' AND ${accessibleDocumentPredicate('$1')}
                 AND ($2::text IS NULL OR d.category = $2)`;
  const from = `FROM documents d
                JOIN document_versions v ON v.id = d.current_version_id
                LEFT JOIN teams ot ON ot.id = d.owner_team_id
               WHERE ${where}`;
  const [list, count] = await Promise.all([
    getPool().query<SourceSummary>(
      `SELECT d.id                 AS "id",
              d.slug               AS "slug",
              d.title              AS "name",
              d.category           AS "category",
              v.version_number     AS "version",
              to_char(v.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
              ot.slug              AS "ownerTeam",
              COALESCE(v.section_count, 0) AS "sectionCount",
              d.updated_at         AS "updatedAt"
         ${from}
        ORDER BY d.title, d.id
        LIMIT $3 OFFSET $4`,
      [teamId, category, filter.limit, filter.offset],
    ),
    getPool().query<{ total: string }>(`SELECT count(*) AS "total" ${from}`, [teamId, category]),
  ]);
  return { items: list.rows, total: Number(count.rows[0]?.total ?? 0) };
}

/** One document, only if the given team may read it. */
export async function findAccessibleDocument(
  teamId: string,
  documentId: string,
): Promise<DocumentSummary | null> {
  const { rows } = await getPool().query<DocumentSummary>(
    `${SELECT_SUMMARY}
      WHERE d.id = $2 AND ${accessibleDocumentPredicate('$1')}`,
    [teamId, documentId],
  );
  return rows[0] ?? null;
}

/** Existence check ignoring permissions. Only for audit decisions, never for responses. */
export async function documentExists(documentId: string): Promise<boolean> {
  const { rowCount } = await getPool().query('SELECT 1 FROM documents WHERE id = $1', [documentId]);
  return rowCount === 1;
}

export type SectionOutline = {
  /** Pass this id to GET /documents/:id/sections/:sectionId. */
  id: string;
  ordinal: number;
  level: number;
  heading: string;
  sectionPath: string;
  pageStart: number | null;
  pageEnd: number | null;
};

/** Heading outline of the document's current version (no body text). */
export async function listCurrentSections(documentId: string): Promise<SectionOutline[]> {
  const { rows } = await getPool().query<SectionOutline>(
    `SELECT s.id, s.ordinal, s.level, s.heading,
            s.section_path AS "sectionPath",
            s.page_start   AS "pageStart",
            s.page_end     AS "pageEnd"
       FROM documents d
       JOIN document_sections s ON s.version_id = d.current_version_id
      WHERE d.id = $1
      ORDER BY s.ordinal`,
    [documentId],
  );
  return rows;
}

export type SectionPassage = {
  ordinal: number;
  content: string;
  pageStart: number | null;
};

export type SectionDetail = SectionOutline & {
  documentId: string;
  documentName: string;
  version: number;
  /**
   * The section text as stored for retrieval: consecutive passages of at most 1,200
   * characters. Neighbouring passages share a short overlap, so they are not joined here.
   */
  passages: SectionPassage[];
};

/**
 * One section of a document's CURRENT version, only if the given team may read the document.
 * The access rule is part of the query. A section of an older version, of a document that is
 * not ready, or of a document the team cannot read is simply not found.
 */
export async function findAccessibleSection(
  teamId: string,
  documentId: string,
  sectionId: string,
): Promise<SectionDetail | null> {
  const { rows } = await getPool().query<Omit<SectionDetail, 'passages'> & { versionId: string }>(
    `SELECT s.id, s.ordinal, s.level, s.heading,
            s.section_path AS "sectionPath",
            s.page_start   AS "pageStart",
            s.page_end     AS "pageEnd",
            d.id           AS "documentId",
            d.title        AS "documentName",
            v.version_number AS "version",
            v.id           AS "versionId"
       FROM documents d
       JOIN document_versions v ON v.id = d.current_version_id
       JOIN document_sections s ON s.version_id = v.id
      WHERE d.id = $2
        AND s.id = $3
        AND d.status = 'ready'
        AND ${accessibleDocumentPredicate('$1')}`,
    [teamId, documentId, sectionId],
  );
  const row = rows[0];
  if (!row) return null;

  const { versionId, ...section } = row;
  const passages = await getPool().query<SectionPassage>(
    `SELECT ordinal, content, page_start AS "pageStart"
       FROM document_chunks
      WHERE section_id = $1 AND version_id = $2
      ORDER BY ordinal`,
    [section.id, versionId],
  );
  return { ...section, passages: passages.rows };
}

export type ManagedDocument = {
  id: string;
  slug: string;
  title: string;
  category: string;
  visibility: 'company' | 'restricted';
  ownerTeamId: string;
};

/**
 * One document, only if it is owned by the given team (the only teams allowed to change it).
 * Admins of other teams get null, exactly as if the document did not exist.
 */
export async function findManagedDocument(
  teamId: string,
  documentId: string,
): Promise<ManagedDocument | null> {
  const { rows } = await getPool().query<ManagedDocument>(
    `SELECT id, slug, title, category, visibility, owner_team_id AS "ownerTeamId"
       FROM documents WHERE id = $2 AND owner_team_id = $1`,
    [teamId, documentId],
  );
  return rows[0] ?? null;
}

/** Slugs of the teams a document is shared with (management view only). */
export async function listDocumentTeamSlugs(documentId: string): Promise<string[]> {
  const { rows } = await getPool().query<{ slug: string }>(
    `SELECT t.slug FROM document_teams dt JOIN teams t ON t.id = dt.team_id
      WHERE dt.document_id = $1 ORDER BY t.slug`,
    [documentId],
  );
  return rows.map((row) => row.slug);
}

export type VersionHistoryEntry = {
  versionNumber: number;
  isCurrent: boolean;
  status: string;
  sourceFilename: string;
  mimeType: string | null;
  fileSizeBytes: number;
  contentHash: string;
  effectiveDate: string | null;
  changeNote: string | null;
  pageCount: number | null;
  sectionCount: number | null;
  chunkCount: number | null;
  uploadedBy: string | null;
  uploadedAt: Date;
};

export async function listVersionHistory(documentId: string): Promise<VersionHistoryEntry[]> {
  const { rows } = await getPool().query<VersionHistoryEntry>(
    `SELECT v.version_number AS "versionNumber",
            (v.id = d.current_version_id) AS "isCurrent",
            v.status,
            v.source_filename AS "sourceFilename",
            v.mime_type       AS "mimeType",
            v.file_size_bytes::int AS "fileSizeBytes",
            v.content_hash    AS "contentHash",
            to_char(v.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
            v.change_note     AS "changeNote",
            v.page_count      AS "pageCount",
            v.section_count   AS "sectionCount",
            v.chunk_count     AS "chunkCount",
            u.email           AS "uploadedBy",
            v.created_at      AS "uploadedAt"
       FROM document_versions v
       JOIN documents d ON d.id = v.document_id
       LEFT JOIN users u ON u.id = v.created_by
      WHERE v.document_id = $1
      ORDER BY v.version_number DESC`,
    [documentId],
  );
  return rows;
}

export async function countVersions(documentId: string): Promise<number> {
  const { rows } = await getPool().query<{ count: string }>(
    'SELECT count(*) AS "count" FROM document_versions WHERE document_id = $1',
    [documentId],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Hard delete. Versions, sections, chunks, embeddings and access rows cascade. */
export async function deleteDocumentById(documentId: string): Promise<void> {
  await getPool().query('DELETE FROM documents WHERE id = $1', [documentId]);
}
