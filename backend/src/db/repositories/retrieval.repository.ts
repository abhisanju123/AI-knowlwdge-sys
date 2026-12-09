import type { RetrievalCandidate } from '../../modules/retrieval/retrieval.types.js';
import { accessibleDocumentPredicate } from './documentAccess.js';
import { toVectorLiteral, type Queryable } from './ingestion.repository.js';

/**
 * Retrieval queries. EVERY query here reads document text, so each one applies the caller's
 * team authorization (accessibleDocumentPredicate) and the "current, ready version only" rule
 * inside SQL itself. Nothing is filtered afterwards in application code, which means content
 * the caller may not read is never loaded into memory, scored, or placed in a prompt.
 *
 * Parameter $1 is always the caller's team id (taken from the authenticated principal).
 */

const MAX_TERMS = 32;
/**
 * Lexemes are produced by PostgreSQL's own text parser, but they are re-checked here before
 * being placed into a tsquery, so no question can inject tsquery operators (& | ! ( ) : * ' <).
 */
const SAFE_TERM = /^[\p{L}\p{N}][\p{L}\p{N}._@-]*$/u;
const MAX_TERM_LENGTH = 64;

/** Only searchable text: the current version of a document whose ingestion finished. */
const CURRENT_READY_DOCUMENT_JOIN = `
  JOIN documents d
    ON d.id = c.document_id
   AND d.current_version_id = c.version_id
   AND d.status = 'ready'`;

/**
 * Limits this transaction's runtime and lets the HNSW index keep scanning until it has found
 * enough rows the caller is *allowed* to read. Without iterative scan, a team that can see few
 * documents could get too few (or zero) vector hits because the index's nearest neighbours
 * belong to documents the team cannot read.
 */
export async function applyRetrievalSessionSettings(
  db: Queryable,
  statementTimeoutMs: number,
): Promise<void> {
  await db.query('SET TRANSACTION READ ONLY');
  await db.query("SELECT set_config('statement_timeout', $1, true)", [String(statementTimeoutMs)]);
  await db.query("SELECT set_config('hnsw.iterative_scan', 'strict_order', true)");
}

/**
 * The question's content words as PostgreSQL stems them (stop words dropped), the same
 * normalisation used for the stored text, so "employees" matches "employee".
 * Pure function of the question: it reads no document data.
 */
export async function extractQueryTerms(db: Queryable, question: string): Promise<string[]> {
  const { rows } = await db.query<{ lexeme: string }>(
    "SELECT lexeme FROM unnest(to_tsvector('english', $1))",
    [question],
  );
  const terms = rows
    .map((row) => row.lexeme)
    .filter((term) => term.length <= MAX_TERM_LENGTH && SAFE_TERM.test(term));
  return [...new Set(terms)].slice(0, MAX_TERMS);
}

/** Ids of the authorized chunks closest to the question, nearest first. */
export async function searchByVector(
  db: Queryable,
  params: { teamId: string; model: string; vector: number[]; limit: number },
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT c.id
       FROM chunk_embeddings e
       JOIN document_chunks c ON c.id = e.chunk_id
       ${CURRENT_READY_DOCUMENT_JOIN}
      WHERE e.model = $2
        AND ${accessibleDocumentPredicate('$1')}
      ORDER BY e.embedding <=> $3::vector, c.id
      LIMIT $4`,
    [params.teamId, params.model, toVectorLiteral(params.vector), params.limit],
  );
  return rows.map((row) => row.id);
}

/** Ids of the authorized chunks containing any of the terms, best keyword match first. */
export async function searchByKeyword(
  db: Queryable,
  params: { teamId: string; terms: string[]; limit: number },
): Promise<string[]> {
  if (params.terms.length === 0) return [];
  const { rows } = await db.query<{ id: string }>(
    `WITH q AS (SELECT to_tsquery('simple', array_to_string($2::text[], ' | ')) AS tsq)
     SELECT c.id
       FROM document_chunks c
       ${CURRENT_READY_DOCUMENT_JOIN}
       CROSS JOIN q
      WHERE c.tsv @@ q.tsq
        AND ${accessibleDocumentPredicate('$1')}
      ORDER BY ts_rank_cd(c.tsv, q.tsq, 32) DESC, c.id
      LIMIT $3`,
    [params.teamId, params.terms, params.limit],
  );
  return rows.map((row) => row.id);
}

interface CandidateRow {
  chunkId: string;
  content: string;
  chunkOrdinal: number;
  pageStart: number | null;
  documentId: string;
  documentSlug: string;
  documentTitle: string;
  category: string;
  version: number;
  effectiveDate: string | null;
  sectionId: string | null;
  sectionTitle: string;
  sectionPath: string;
  sectionPageEnd: number | null;
  cosine: number;
  keywordScore: number;
  termCoverage: number;
  headingCoverage: number;
}

/**
 * Loads text and citation metadata for the candidate chunk ids, with every scoring signal.
 *
 * The authorization predicate is applied AGAIN here, even though the candidate ids already
 * came from authorized searches: this is the only place content is read, so it must not
 * depend on how the ids were obtained.
 */
export async function loadAuthorizedCandidates(
  db: Queryable,
  params: { teamId: string; model: string; vector: number[]; terms: string[]; chunkIds: string[] },
): Promise<RetrievalCandidate[]> {
  if (params.chunkIds.length === 0) return [];
  const { rows } = await db.query<CandidateRow>(
    `WITH q AS (
       SELECT to_tsquery('simple', NULLIF(array_to_string($4::text[], ' | '), '')) AS tsq
     )
     SELECT c.id                       AS "chunkId",
            c.content                  AS "content",
            c.ordinal                  AS "chunkOrdinal",
            c.page_start               AS "pageStart",
            d.id                       AS "documentId",
            d.slug                     AS "documentSlug",
            d.title                    AS "documentTitle",
            d.category                 AS "category",
            v.version_number           AS "version",
            to_char(v.effective_date, 'YYYY-MM-DD') AS "effectiveDate",
            s.id                       AS "sectionId",
            COALESCE(s.heading, d.title)      AS "sectionTitle",
            COALESCE(s.section_path, d.title) AS "sectionPath",
            s.page_end                 AS "sectionPageEnd",
            COALESCE(1 - (e.embedding <=> $5::vector), 0)::float8 AS "cosine",
            COALESCE(ts_rank_cd(c.tsv, q.tsq, 32), 0)::float8     AS "keywordScore",
            (SELECT count(*) FROM unnest($4::text[]) AS t(term)
              WHERE c.tsv @@ to_tsquery('simple', t.term))::float8
              / GREATEST(cardinality($4::text[]), 1)              AS "termCoverage",
            (SELECT count(*) FROM unnest($4::text[]) AS t(term)
              WHERE to_tsvector('english', d.title || ' ' || COALESCE(s.section_path, ''))
                    @@ to_tsquery('simple', t.term))::float8
              / GREATEST(cardinality($4::text[]), 1)              AS "headingCoverage"
       FROM document_chunks c
       ${CURRENT_READY_DOCUMENT_JOIN}
       JOIN document_versions v ON v.id = c.version_id
       LEFT JOIN document_sections s ON s.id = c.section_id AND s.version_id = c.version_id
       LEFT JOIN chunk_embeddings e ON e.chunk_id = c.id AND e.model = $3
       CROSS JOIN q
      WHERE c.id = ANY($2::uuid[])
        AND ${accessibleDocumentPredicate('$1')}`,
    [params.teamId, params.chunkIds, params.model, params.terms, toVectorLiteral(params.vector)],
  );
  return rows;
}
