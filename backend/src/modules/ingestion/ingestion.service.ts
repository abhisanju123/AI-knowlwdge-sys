import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDefaultEmbedder } from '../../ai/embeddings/ollamaEmbedder.js';
import { EmbeddingError, type Embedder } from '../../ai/embeddings/embedder.js';
import { env } from '../../config/env.js';
import {
  documentExists,
  findManagedDocument,
  type ManagedDocument,
} from '../../db/repositories/document.repository.js';
import {
  activateVersion,
  findDuplicateAmongAccessible,
  findTeamsBySlugs,
  findVersionByHash,
  insertChunks,
  insertDocument,
  insertEmbeddings,
  insertSections,
  insertVersion,
  lockDocument,
  nextVersionNumber,
  replaceDocumentTeams,
  deleteSupersededEmbeddings,
  type DocumentCategory,
  type DocumentVisibility,
} from '../../db/repositories/ingestion.repository.js';
import { getPool } from '../../db/pool.js';
import { withTransaction } from '../../db/transaction.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from '../../shared/errors/AppError.js';
import { logger } from '../../shared/logger.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';
import { validateUploadedFile, type UploadedFile, type ValidatedFile } from './fileValidation.js';
import { buildDocumentSlug, deriveTitle, extractEffectiveDate } from './metadata.js';
import { parseDocument } from './parsers/index.js';
import { splitDocument, type SplitResult } from './splitter.js';

export interface IngestionStats {
  pages: number | null;
  sections: number;
  chunks: number;
}

export interface IngestionResult {
  document: { id: string; slug: string; title: string };
  version: { id: string; versionNumber: number };
  stats: IngestionStats;
}

export interface CreateDocumentInput {
  principal: Principal;
  file: UploadedFile;
  /** Optional: defaults to the title found inside the file, then the file name. */
  title?: string | undefined;
  slug?: string | undefined;
  category: DocumentCategory;
  visibility: DocumentVisibility;
  /** Team slugs (besides the owner team) that may read a restricted document. */
  sharedWith: string[];
  /** Optional: defaults to an "Effective Date" found in the file. */
  effectiveDate?: string | undefined;
  changeNote?: string | undefined;
}

export interface AddVersionInput {
  principal: Principal;
  documentId: string;
  file: UploadedFile;
  effectiveDate?: string | undefined;
  changeNote?: string | undefined;
}

export interface IngestionDeps {
  audit: AuditContext;
  embedder?: Embedder;
}

/** Text that is embedded for a chunk: the section path gives the vector its context. */
export function embeddingInput(sectionPath: string, content: string): string {
  return `Section: ${sectionPath}\n\n${content}`;
}

interface PreparedContent {
  validated: ValidatedFile;
  split: SplitResult;
  vectors: number[][];
  embeddingModel: string;
  title: string;
  effectiveDate: string | null;
  pageCount: number | null;
}

/**
 * Everything that can fail on bad input or a flaky service happens here, BEFORE the database
 * transaction opens: validate, parse, split and embed. A rejected or failed upload therefore
 * leaves no partial rows behind.
 */
async function prepareContent(
  file: UploadedFile,
  embedder: Embedder,
  overrides: { effectiveDate?: string | undefined },
): Promise<PreparedContent> {
  const validated = validateUploadedFile(file, { maxBytes: env.INGEST_MAX_FILE_BYTES });
  const parsed = await parseDocument(validated);
  const split = splitDocument(parsed);

  const sectionPathById = new Map(split.sections.map((s) => [s.id, s.sectionPath]));
  let vectors: number[][];
  try {
    vectors = await embedder.embedDocuments(
      split.chunks.map((chunk) =>
        embeddingInput(sectionPathById.get(chunk.sectionId) ?? '', chunk.content),
      ),
    );
  } catch (err) {
    if (err instanceof EmbeddingError) {
      logger.error({ err }, 'Embedding failed during ingestion');
      throw new ServiceUnavailableError('The embedding service is unavailable; please retry later');
    }
    throw err;
  }
  if (vectors.length !== split.chunks.length) {
    throw new ServiceUnavailableError('The embedding service returned an incomplete result');
  }

  return {
    validated,
    split,
    vectors,
    embeddingModel: embedder.model,
    title: deriveTitle(parsed, validated.filename),
    effectiveDate: overrides.effectiveDate ?? extractEffectiveDate(parsed),
    pageCount: parsed.pageCount,
  };
}

interface PersistArgs {
  documentId: string;
  versionNumber: number;
  content: PreparedContent;
  principal: Principal;
  changeNote: string | undefined;
}

/** Writes one fully prepared version (sections, chunks, vectors) and makes it current. */
async function persistVersion(client: PoolClient, args: PersistArgs): Promise<string> {
  const { content, documentId, principal } = args;
  const { validated, split } = content;

  const versionId = await insertVersion(client, {
    documentId,
    versionNumber: args.versionNumber,
    sourceFilename: validated.filename,
    mimeType: validated.mimeType,
    fileSizeBytes: validated.sizeBytes,
    contentHash: validated.sha256,
    effectiveDate: content.effectiveDate,
    changeNote: args.changeNote ?? null,
    pageCount: content.pageCount,
    createdBy: principal.userId,
  });

  await insertSections(client, versionId, split.sections);
  const chunkRows = split.chunks.map((chunk) => ({ ...chunk, id: randomUUID() }));
  await insertChunks(client, documentId, versionId, chunkRows);
  await insertEmbeddings(
    client,
    content.embeddingModel,
    chunkRows.map((chunk, index) => ({ chunkId: chunk.id, vector: content.vectors[index] ?? [] })),
  );

  await activateVersion(client, {
    documentId,
    versionId,
    sectionCount: split.sections.length,
    chunkCount: split.chunks.length,
  });
  // Old vectors go away so search only ever sees the current content; text stays as history.
  await deleteSupersededEmbeddings(client, documentId, versionId);
  return versionId;
}

function statsOf(content: PreparedContent): IngestionStats {
  return {
    pages: content.pageCount,
    sections: content.split.sections.length,
    chunks: content.split.chunks.length,
  };
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === '23505' &&
    (err as { constraint?: string }).constraint === constraint
  );
}

async function auditFailure(
  deps: IngestionDeps,
  action: string,
  err: unknown,
  resourceId?: string,
): Promise<void> {
  await recordAudit({
    ...deps.audit,
    action,
    outcome: 'failure',
    resourceType: 'document',
    resourceId,
    metadata: { reason: err instanceof Error ? err.message.slice(0, 300) : 'unknown' },
  });
}

/** Resolves and validates the extra teams a restricted document is shared with. */
async function resolveShareTargets(principal: Principal, sharedWith: string[]): Promise<string[]> {
  const wanted = [...new Set(sharedWith)].filter((slug) => slug !== principal.teamSlug);
  if (wanted.length === 0) return [];
  const teams = await findTeamsBySlugs(getPool(), wanted);
  const known = new Set(teams.map((team) => team.slug));
  const unknown = wanted.filter((slug) => !known.has(slug));
  if (unknown.length > 0) {
    throw new ValidationError(`Unknown team(s): ${unknown.join(', ')}`);
  }
  return teams.map((team) => team.id);
}

/**
 * Ingests a new document: validate -> parse -> split -> embed -> store (one transaction).
 * The document is owned by the uploader's team, taken from the authenticated principal.
 */
export async function createDocument(
  input: CreateDocumentInput,
  deps: IngestionDeps,
): Promise<IngestionResult> {
  const { principal } = input;
  const embedder = deps.embedder ?? getDefaultEmbedder();

  try {
    const shareTeamIds =
      input.visibility === 'restricted'
        ? await resolveShareTargets(principal, input.sharedWith)
        : [];
    const content = await prepareContent(input.file, embedder, {
      effectiveDate: input.effectiveDate,
    });

    // Only documents this team can already read are considered, so the error never reveals
    // another team's confidential document.
    const duplicate = await findDuplicateAmongAccessible(
      getPool(),
      principal.teamId,
      content.validated.sha256,
    );
    if (duplicate) {
      throw new ConflictError(
        'DUPLICATE_DOCUMENT',
        'This file has already been uploaded',
        duplicate,
      );
    }

    const title = input.title?.trim() || content.title;
    const slug = buildDocumentSlug(principal.teamSlug, input.slug?.trim() || title);

    const result = await withTransaction(async (client) => {
      const documentId = await insertDocument(client, {
        slug,
        title,
        category: input.category,
        visibility: input.visibility,
        ownerTeamId: principal.teamId,
        createdBy: principal.userId,
      });
      if (input.visibility === 'restricted') {
        // The owner team always keeps access to its own restricted document.
        await replaceDocumentTeams(
          client,
          documentId,
          [principal.teamId, ...shareTeamIds],
          principal.userId,
        );
      }
      const versionId = await persistVersion(client, {
        documentId,
        versionNumber: 1,
        content,
        principal,
        changeNote: input.changeNote,
      });
      return { documentId, versionId };
    });

    await recordAudit({
      ...deps.audit,
      action: AuditAction.DocumentCreated,
      outcome: 'success',
      resourceType: 'document',
      resourceId: result.documentId,
      metadata: { slug, version: 1, ...statsOf(content), visibility: input.visibility },
    });

    return {
      document: { id: result.documentId, slug, title },
      version: { id: result.versionId, versionNumber: 1 },
      stats: statsOf(content),
    };
  } catch (err) {
    if (isUniqueViolation(err, 'documents_slug_key')) {
      throw new ConflictError('SLUG_TAKEN', 'A document with this slug already exists');
    }
    if (!(err instanceof ConflictError))
      await auditFailure(deps, AuditAction.DocumentIngestFailed, err);
    throw err;
  }
}

/**
 * Returns the document only if the caller's team owns it. Everyone else gets the same 404 as
 * for a missing document, and the denied attempt is audited.
 */
export async function requireManagedDocument(
  principal: Principal,
  documentId: string,
  audit: AuditContext,
  action: string,
): Promise<ManagedDocument> {
  const managed = await findManagedDocument(principal.teamId, documentId);
  if (managed) return managed;

  if (await documentExists(documentId)) {
    await recordAudit({
      ...audit,
      action: AuditAction.DocumentManageDenied,
      outcome: 'denied',
      resourceType: 'document',
      resourceId: documentId,
      metadata: { attempted: action },
    });
  }
  throw new NotFoundError('Document not found');
}

/**
 * Uploads a new version of an existing document (re-ingestion). The previous version stays
 * as history; only the new one is searchable.
 */
export async function addDocumentVersion(
  input: AddVersionInput,
  deps: IngestionDeps,
): Promise<IngestionResult> {
  const { principal, documentId } = input;
  const embedder = deps.embedder ?? getDefaultEmbedder();
  const document = await requireManagedDocument(principal, documentId, deps.audit, 'add_version');

  try {
    const content = await prepareContent(input.file, embedder, {
      effectiveDate: input.effectiveDate,
    });

    const existing = await findVersionByHash(getPool(), documentId, content.validated.sha256);
    if (existing) {
      throw new ConflictError(
        'DUPLICATE_DOCUMENT',
        'This file has already been uploaded for this document',
        {
          documentId,
          versionNumber: existing.versionNumber,
        },
      );
    }

    const { versionId, versionNumber } = await withTransaction(async (client) => {
      // Serialise concurrent uploads and re-check ownership under the lock.
      const locked = await lockDocument(client, documentId);
      if (!locked || locked.ownerTeamId !== principal.teamId)
        throw new NotFoundError('Document not found');

      const number = await nextVersionNumber(client, documentId);
      const id = await persistVersion(client, {
        documentId,
        versionNumber: number,
        content,
        principal,
        changeNote: input.changeNote,
      });
      return { versionId: id, versionNumber: number };
    });

    await recordAudit({
      ...deps.audit,
      action: AuditAction.DocumentVersionAdded,
      outcome: 'success',
      resourceType: 'document',
      resourceId: documentId,
      metadata: { slug: document.slug, version: versionNumber, ...statsOf(content) },
    });

    return {
      document: { id: document.id, slug: document.slug, title: document.title },
      version: { id: versionId, versionNumber },
      stats: statsOf(content),
    };
  } catch (err) {
    if (isUniqueViolation(err, 'document_versions_hash_key')) {
      throw new ConflictError(
        'DUPLICATE_DOCUMENT',
        'This file has already been uploaded for this document',
        {
          documentId,
        },
      );
    }
    if (!(err instanceof ConflictError)) {
      await auditFailure(deps, AuditAction.DocumentIngestFailed, err, documentId);
    }
    throw err;
  }
}
