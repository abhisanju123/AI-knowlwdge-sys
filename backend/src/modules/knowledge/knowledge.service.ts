import type { Embedder } from '../../ai/embeddings/embedder.js';
import {
  findAccessibleSection,
  type SectionDetail,
  type SourceSummary,
} from '../../db/repositories/document.repository.js';
import { NotFoundError } from '../../shared/errors/AppError.js';
import type { Page, PaginationQuery } from '../../shared/pagination.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';
import { getDocument } from '../documents/documents.service.js';
import type { RetrievalConfig } from '../retrieval/retrieval.config.js';
import { retrieveSections, type RetrievalInput } from '../retrieval/retrieval.service.js';
import type { RetrievalResponse } from '../retrieval/retrieval.types.js';
import { listSources } from '../sources/sources.service.js';

/**
 * The knowledge service: the one place where "what may this caller read?" is enforced for every
 * channel that exposes company knowledge (the REST API and the MCP server). Channels only
 * authenticate the caller and translate protocols; they never decide access.
 *
 * Every function takes the caller as a `Principal`, which is built on the server from the API
 * key. No function accepts a team (or any other identity) as input, so no channel can pass one.
 */

/** The only message for a section that cannot be returned, whatever the reason. */
export const SECTION_NOT_FOUND = 'Section not found';

export interface KnowledgeSearchDeps {
  embedder?: Embedder;
  config?: RetrievalConfig;
}

/** Hybrid search over the sections the caller's team may read. */
export function searchKnowledge(
  principal: Principal,
  input: RetrievalInput,
  audit: AuditContext,
  deps: KnowledgeSearchDeps = {},
): Promise<RetrievalResponse> {
  return retrieveSections(principal, input, { ...deps, audit });
}

/**
 * One section of a document's current version, with its text.
 *
 * A missing document, a document the caller's team may not read, a section that does not belong
 * to that document, an outdated section and a document that is not ready are all the same
 * `NotFoundError('Section not found')`. Nothing in the response, status or message tells the
 * caller which of them it was, or that a restricted document exists. A denial is still written
 * to the audit log (by `getDocument`).
 */
export async function getKnowledgeSection(
  principal: Principal,
  input: { documentId: string; sectionId: string },
  audit: AuditContext,
): Promise<SectionDetail> {
  try {
    await getDocument(principal, input.documentId, audit);
  } catch (err) {
    if (err instanceof NotFoundError) throw new NotFoundError(SECTION_NOT_FOUND);
    throw err;
  }

  // The section query applies the access rule again and pins the section to the document.
  const section = await findAccessibleSection(principal.teamId, input.documentId, input.sectionId);
  if (!section) throw new NotFoundError(SECTION_NOT_FOUND);
  return section;
}

/** One page of the sources (ready documents) the caller's team may ask questions about. */
export async function listKnowledgeSources(
  principal: Principal,
  query: { category?: string | undefined } & PaginationQuery,
  audit: AuditContext,
): Promise<Page<SourceSummary>> {
  const page = await listSources(principal, query);

  await recordAudit({
    ...audit,
    action: AuditAction.SourcesListed,
    outcome: 'success',
    resourceType: 'source',
    metadata: {
      returned: page.items.length,
      total: page.total,
      ...(query.category ? { category: query.category } : {}),
    },
  });
  return page;
}
