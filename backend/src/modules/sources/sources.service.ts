import {
  listAccessibleSources,
  type SourceSummary,
} from '../../db/repositories/document.repository.js';
import { offsetOf, type Page, type PaginationQuery } from '../../shared/pagination.js';
import type { Principal } from '../auth/auth.types.js';

/**
 * One page of the sources the caller's team can ask questions about: ready documents the team
 * may read. The team comes from the principal, never from the client.
 */
export function listSources(
  principal: Principal,
  query: { category?: string | undefined } & PaginationQuery,
): Promise<Page<SourceSummary>> {
  return listAccessibleSources(principal.teamId, {
    category: query.category,
    limit: query.limit,
    offset: offsetOf(query),
  });
}
