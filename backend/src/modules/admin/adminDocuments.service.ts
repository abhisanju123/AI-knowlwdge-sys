import {
  countVersions,
  deleteDocumentById,
  findAccessibleDocument,
  listDocumentTeamSlugs,
  listVersionHistory,
  type DocumentSummary,
  type VersionHistoryEntry,
} from '../../db/repositories/document.repository.js';
import {
  findTeamsBySlugs,
  lockDocument,
  replaceDocumentTeams,
  type DocumentCategory,
  type DocumentVisibility,
} from '../../db/repositories/ingestion.repository.js';
import { getPool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import { NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';
import { requireManagedDocument } from '../ingestion/ingestion.service.js';

export interface ManagedDocumentView extends DocumentSummary {
  /** Teams (slugs) that may read the document. Only ever returned to the owner team's admins. */
  accessTeams: string[];
}

export interface UpdateDocumentInput {
  title?: string | undefined;
  category?: DocumentCategory | undefined;
  visibility?: DocumentVisibility | undefined;
  sharedWith?: string[] | undefined;
}

/** A document as its owner team's admin sees it (includes who it is shared with). */
export async function getManagedDocumentView(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
): Promise<ManagedDocumentView> {
  await requireManagedDocument(principal, documentId, audit, 'view');
  const summary = await findAccessibleDocument(principal.teamId, documentId);
  if (!summary) throw new NotFoundError('Document not found');
  return { ...summary, accessTeams: await listDocumentTeamSlugs(documentId) };
}

export async function listDocumentVersions(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
): Promise<VersionHistoryEntry[]> {
  await requireManagedDocument(principal, documentId, audit, 'list_versions');
  return listVersionHistory(documentId);
}

/**
 * Edits document-level metadata and access. Content (and therefore embeddings) is untouched:
 * titles are not part of the embedded text, so no re-embedding is needed.
 */
export async function updateDocument(
  principal: Principal,
  documentId: string,
  input: UpdateDocumentInput,
  audit: AuditContext,
): Promise<ManagedDocumentView> {
  const existing = await requireManagedDocument(principal, documentId, audit, 'update');

  let shareTeamIds: string[] | undefined;
  if (input.sharedWith !== undefined) {
    const wanted = [...new Set(input.sharedWith)].filter((slug) => slug !== principal.teamSlug);
    const teams = await findTeamsBySlugs(getPool(), wanted);
    const known = new Set(teams.map((team) => team.slug));
    const unknown = wanted.filter((slug) => !known.has(slug));
    if (unknown.length > 0) throw new ValidationError(`Unknown team(s): ${unknown.join(', ')}`);
    shareTeamIds = teams.map((team) => team.id);
  }

  const changed: string[] = [];
  await withTransaction(async (client) => {
    const locked = await lockDocument(client, documentId);
    if (!locked || locked.ownerTeamId !== principal.teamId)
      throw new NotFoundError('Document not found');

    const sets: string[] = [];
    const values: unknown[] = [documentId];
    const add = (column: string, value: unknown, label: string) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
      changed.push(label);
    };
    if (input.title !== undefined) add('title', input.title, 'title');
    if (input.category !== undefined) add('category', input.category, 'category');
    if (input.visibility !== undefined) add('visibility', input.visibility, 'visibility');
    if (sets.length > 0) {
      await client.query(`UPDATE documents SET ${sets.join(', ')} WHERE id = $1`, values);
    }

    const { rows } = await client.query<{ visibility: DocumentVisibility }>(
      'SELECT visibility FROM documents WHERE id = $1',
      [documentId],
    );
    const visibility = rows[0]?.visibility ?? 'restricted';

    if (visibility === 'company') {
      // Company-wide documents need no access list.
      if (input.visibility !== undefined || input.sharedWith !== undefined) {
        await replaceDocumentTeams(client, documentId, [], principal.userId);
      }
    } else if (
      input.sharedWith !== undefined ||
      (existing.visibility === 'company' && input.visibility === 'restricted')
    ) {
      // Restricted: the owner team always keeps access; the rest is exactly what was asked.
      await replaceDocumentTeams(
        client,
        documentId,
        [principal.teamId, ...(shareTeamIds ?? [])],
        principal.userId,
      );
    }
    if (input.sharedWith !== undefined) changed.push('sharedWith');
  });

  await recordAudit({
    ...audit,
    action: AuditAction.DocumentUpdated,
    outcome: 'success',
    resourceType: 'document',
    resourceId: documentId,
    metadata: { changed },
  });
  return getManagedDocumentView(principal, documentId, audit);
}

/**
 * Permanently deletes a document with every version, section, chunk and embedding.
 * The audit entry keeps what was deleted (slug, title, version count) and who did it.
 */
export async function deleteDocument(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
): Promise<void> {
  const document = await requireManagedDocument(principal, documentId, audit, 'delete');
  const versions = await countVersions(documentId);
  await deleteDocumentById(documentId);

  await recordAudit({
    ...audit,
    action: AuditAction.DocumentDeleted,
    outcome: 'success',
    resourceType: 'document',
    resourceId: documentId,
    metadata: { slug: document.slug, title: document.title, versionsDeleted: versions },
  });
}
