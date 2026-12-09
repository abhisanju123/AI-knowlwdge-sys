import { createHash } from 'node:crypto';
import type { Embedder } from '../../ai/embeddings/embedder.js';
import { getDefaultEmbedder } from '../../ai/embeddings/ollamaEmbedder.js';
import {
  applyRetrievalSessionSettings,
  extractQueryTerms,
  loadAuthorizedCandidates,
  searchByKeyword,
  searchByVector,
} from '../../db/repositories/retrieval.repository.js';
import { withTransaction } from '../../db/transaction.js';
import { logger } from '../../shared/logger.js';
import { AppError, ServiceUnavailableError } from '../../shared/errors/AppError.js';
import type { AuditRecord } from '../../db/repositories/audit.repository.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';
import { dedupeRanked } from './dedupe.js';
import { rerank } from './rerank.js';
import { loadRetrievalConfig, type RetrievalConfig } from './retrieval.config.js';
import type { RankedCandidate, RetrievalResponse, RetrievedSection } from './retrieval.types.js';

export interface RetrievalInput {
  query: string;
  limit?: number | undefined;
}

export interface RetrievalDeps {
  embedder?: Embedder;
  config?: RetrievalConfig;
  /** Request details for the audit log (omit for non-HTTP callers such as the eval CLI). */
  audit?: AuditContext | false;
}

/** The question is audited as a short hash, never as text: questions can contain secrets. */
function queryFingerprint(query: string): string {
  return createHash('sha256').update(query).digest('hex').slice(0, 16);
}

function toSection(candidate: RankedCandidate): RetrievedSection {
  return {
    chunkId: candidate.chunkId,
    content: candidate.content,
    score: Number(candidate.score.toFixed(4)),
    scores: {
      vector: Number(candidate.signals.semantic.toFixed(4)),
      keyword: Number(candidate.signals.lexical.toFixed(4)),
      heading: Number(candidate.signals.heading.toFixed(4)),
    },
    citation: {
      documentId: candidate.documentId,
      documentSlug: candidate.documentSlug,
      documentName: candidate.documentTitle,
      category: candidate.category,
      version: candidate.version,
      effectiveDate: candidate.effectiveDate,
      sectionId: candidate.sectionId,
      sectionTitle: candidate.sectionTitle,
      sectionPath: candidate.sectionPath,
      pageStart: candidate.pageStart,
      pageEnd: candidate.sectionPageEnd,
    },
  };
}

/**
 * Finds the sections of company documents that answer a question, for the caller's team only.
 *
 *  1. Embed the question (outside any DB transaction, so a slow model never holds a connection).
 *  2. In one read-only transaction: run the vector search and the keyword search. Both apply
 *     the team authorization inside SQL, so unauthorized text is never selected.
 *  3. Load text + citation metadata for the union of candidates (authorization applied again).
 *  4. Rerank on absolute 0..1 scores, drop everything below the relevance threshold, remove
 *     duplicates, and keep the top `limit`.
 *
 * Returns an empty list when nothing authorized is relevant. The response never says whether
 * documents exist that the caller cannot read, and a lack of results looks the same whether
 * the corpus has no answer or the answer lives in a restricted document.
 *
 * Embedding or database failures are reported as 503, never as an empty result, so an outage
 * can't be mistaken for "no answer".
 */
export async function retrieveSections(
  principal: Principal,
  input: RetrievalInput,
  deps: RetrievalDeps = {},
): Promise<RetrievalResponse> {
  const config = deps.config ?? loadRetrievalConfig();
  const embedder = deps.embedder ?? getDefaultEmbedder();
  const query = input.query.replace(/\s+/g, ' ').trim();
  const limit = Math.min(input.limit ?? config.defaultLimit, config.maxLimit);
  const fingerprint = queryFingerprint(query);
  const audit = async (record: Omit<AuditRecord, 'action' | 'resourceType'>): Promise<void> => {
    if (deps.audit === false) return;
    await recordAudit({
      ...deps.audit,
      ...record,
      action: AuditAction.SearchPerformed,
      resourceType: 'search',
    });
  };

  try {
    const vector = await embedder.embedQuery(query);

    const ranked = await withTransaction(async (client) => {
      await applyRetrievalSessionSettings(client, config.statementTimeoutMs);
      const terms = await extractQueryTerms(client, query);
      const vectorOrder = await searchByVector(client, {
        teamId: principal.teamId,
        model: embedder.model,
        vector,
        limit: config.vectorCandidates,
      });
      const keywordOrder = await searchByKeyword(client, {
        teamId: principal.teamId,
        terms,
        limit: config.keywordCandidates,
      });
      const chunkIds = [...new Set([...vectorOrder, ...keywordOrder])];
      const candidates = await loadAuthorizedCandidates(client, {
        teamId: principal.teamId,
        model: embedder.model,
        vector,
        terms,
        chunkIds,
      });
      return rerank(candidates, vectorOrder, keywordOrder, config);
    });

    const relevant = ranked.filter((candidate) => candidate.score >= config.minScore);
    const results = dedupeRanked(relevant, config.nearDuplicateThreshold)
      .slice(0, limit)
      .map(toSection);

    await audit({
      outcome: 'success',
      metadata: {
        queryHash: fingerprint,
        queryLength: query.length,
        returned: results.length,
        documentIds: [...new Set(results.map((r) => r.citation.documentId))],
      },
    });

    return {
      query,
      results,
      meta: { mode: 'hybrid', minScore: config.minScore, limit, returned: results.length },
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.error({ err }, 'Retrieval failed');
    await audit({
      outcome: 'failure',
      metadata: { queryHash: fingerprint, queryLength: query.length },
    });
    throw new ServiceUnavailableError('Search is temporarily unavailable. Please try again.');
  }
}
