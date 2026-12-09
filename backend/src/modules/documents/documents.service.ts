import {
  documentExists,
  findAccessibleDocument,
  listAccessibleDocuments,
  listCurrentSections,
  type DocumentSummary,
  type SectionOutline,
} from '../../db/repositories/document.repository.js';
import { NotFoundError } from '../../shared/errors/AppError.js';
import { offsetOf, type Page, type PaginationQuery } from '../../shared/pagination.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';

/**
 * Heading outline (no body text) of a document's current version. Goes through getDocument,
 * so it has exactly the same permission check, 404 behaviour and auditing.
 */
export async function getDocumentSections(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
): Promise<SectionOutline[]> {
  await getDocument(principal, documentId, audit);
  return listCurrentSections(documentId);
}

/**
 * One page of the documents visible to the caller's team. The team comes from the principal,
 * never from the client.
 */
export function listDocuments(
  principal: Principal,
  query: { category?: string | undefined } & PaginationQuery,
): Promise<Page<DocumentSummary>> {
  return listAccessibleDocuments(principal.teamId, {
    category: query.category,
    limit: query.limit,
    offset: offsetOf(query),
  });
}

/**
 * Returns one document if the caller's team may read it.
 * A document that exists but is not permitted looks exactly like one that does not exist
 * (404), so callers cannot probe for confidential documents. The denial is still audited.
 */
export async function getDocument(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
): Promise<DocumentSummary> {
  const document = await findAccessibleDocument(principal.teamId, documentId);

  if (document) {
    await recordAudit({
      ...audit,
      action: AuditAction.DocumentRead,
      outcome: 'success',
      resourceType: 'document',
      resourceId: documentId,
    });
    return document;
  }

  if (await documentExists(documentId)) {
    await recordAudit({
      ...audit,
      action: AuditAction.DocumentAccessDenied,
      outcome: 'denied',
      resourceType: 'document',
      resourceId: documentId,
    });
  }
  throw new NotFoundError('Document not found');
}
