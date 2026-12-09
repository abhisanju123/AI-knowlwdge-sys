import type { Embedder } from '../../ai/embeddings/embedder.js';
import type { ChatModel } from '../../ai/llm/chatModel.js';
import { env } from '../../config/env.js';
import { getPool } from '../../db/pool.js';
import { findAccessibleSection } from '../../db/repositories/document.repository.js';
import { askQuestion } from '../agent/agent.service.js';
import type { AgentResult } from '../agent/agent.types.js';
import type { Principal } from '../auth/auth.types.js';
import { loadRetrievalConfig } from '../retrieval/retrieval.config.js';
import { retrieveSections } from '../retrieval/retrieval.service.js';
import {
  checkCitation,
  scoreAnswer,
  scoreRetrieval,
  summarizeAccess,
  summarizeAnswers,
  summarizeRetrieval,
  validateGroundTruth,
  type AccessProbe,
  type AccessSummary,
  type AnswerOutcome,
  type AnswerSummary,
  type CitationCheck,
  type GroundTruth,
  type GroundTruthEntry,
  type RetrievalOutcome,
  type RetrievalSummary,
} from './ragEvaluation.js';

/** Cut-offs reported for retrieval; the largest is also how many sections are retrieved. */
export const EVAL_KS = [1, 3, 5];

export interface EntryResult {
  entry: GroundTruthEntry;
  retrieval: RetrievalOutcome;
  /** Slug and heading of the sections retrieval returned, best first (for the report). */
  retrieved: { documentSlug: string; sectionTitle: string; score: number }[];
  answer: AnswerOutcome;
  agent: {
    answer: string;
    answered: boolean;
    reason: AgentResult['reason'];
    citations: { source: number; documentSlug: string; sectionTitle: string }[];
    citationChecks: CitationCheck[];
  };
  seconds: number;
}

export interface RagEvaluationRun {
  generatedAt: string;
  chatModel: string;
  embeddingModel: string;
  retrievalMinScore: number;
  ks: number[];
  documentsInDatabase: number;
  entries: EntryResult[];
  probes: AccessProbe[];
  retrieval: RetrievalSummary;
  answers: AnswerSummary;
  access: AccessSummary;
}

export interface RagRunDeps {
  embedder?: Embedder;
  chat?: ChatModel;
  onProgress?: (done: number, total: number, entry: GroundTruthEntry) => void;
}

const principalCache = new Map<string, Principal>();

/** A principal built from the team row, like the other evaluation tools (it carries no key). */
async function principalFor(teamSlug: string): Promise<Principal> {
  const cached = principalCache.get(teamSlug);
  if (cached) return cached;
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  const team = rows[0];
  if (!team) throw new Error(`Unknown team in the ground truth: ${teamSlug}`);
  const principal: Principal = {
    apiKeyId: 'eval',
    userId: 'eval',
    role: 'member',
    teamId: team.id,
    teamSlug,
  };
  principalCache.set(teamSlug, principal);
  return principal;
}

/** Ready documents of the database: slug -> owner team slug. */
async function loadDocumentOwners(): Promise<Map<string, string>> {
  const { rows } = await getPool().query<{ slug: string; team: string }>(
    `SELECT d.slug, t.slug AS team
       FROM documents d JOIN teams t ON t.id = d.owner_team_id
      WHERE d.status = 'ready'`,
  );
  return new Map(rows.map((row) => [row.slug, row.team]));
}

/** The id of a document and of its first section (the documents are ingested before this). */
async function firstSection(
  slug: string,
): Promise<{ documentId: string; sectionId: string } | null> {
  const { rows } = await getPool().query<{ documentId: string; sectionId: string }>(
    `SELECT d.id AS "documentId", s.id AS "sectionId"
       FROM documents d JOIN document_sections s ON s.version_id = d.current_version_id
      WHERE d.slug = $1
      ORDER BY s.ordinal LIMIT 1`,
    [slug],
  );
  return rows[0] ?? null;
}

async function canRead(
  principal: Principal,
  target: { documentId: string; sectionId: string },
): Promise<boolean> {
  return (
    (await findAccessibleSection(principal.teamId, target.documentId, target.sectionId)) !== null
  );
}

/** Tries to read each restricted document directly (by ids) as every team that may not. */
async function probeDirectAccess(truth: GroundTruth): Promise<AccessProbe[]> {
  const attempts = new Map<string, { team: string; slug: string; owner: string }>();
  for (const entry of truth.entries) {
    if (entry.kind !== 'restricted') continue;
    for (const slug of entry.forbiddenDocuments) {
      attempts.set(`${entry.askingTeam}/${slug}`, {
        team: entry.askingTeam,
        slug,
        owner: truth.documents[slug] ?? entry.expectedTeam,
      });
    }
  }

  const probes: AccessProbe[] = [];
  for (const { team, slug, owner } of attempts.values()) {
    const target = await firstSection(slug);
    if (!target) throw new Error(`The restricted document ${slug} is not in the database`);
    probes.push({
      team,
      documentSlug: slug,
      accessible: await canRead(await principalFor(team), target),
      controlReadable: await canRead(await principalFor(owner), target),
    });
  }
  return probes;
}

/** Looks every citation of an answer up as the asking team, the way a client would. */
async function checkCitations(principal: Principal, result: AgentResult): Promise<CitationCheck[]> {
  const checks: CitationCheck[] = [];
  for (const citation of result.citations) {
    const section = citation.sectionId
      ? await findAccessibleSection(principal.teamId, citation.documentId, citation.sectionId)
      : null;
    checks.push(
      checkCitation(
        citation,
        section
          ? {
              heading: section.heading,
              text: section.passages.map((passage) => passage.content).join('\n'),
            }
          : null,
      ),
    );
  }
  return checks;
}

/**
 * Runs every ground-truth question through retrieval and through the agent as the asking team,
 * then scores the real results. Needs the database with the dataset ingested and Ollama.
 * It throws on an outage (it never records an outage as a wrong answer).
 */
export async function runRagEvaluation(
  truth: GroundTruth,
  deps: RagRunDeps = {},
): Promise<RagEvaluationRun> {
  const problems = validateGroundTruth(truth);
  if (problems.length > 0) throw new Error(`Invalid ground truth:\n${problems.join('\n')}`);

  const owners = await loadDocumentOwners();
  const missing = Object.entries(truth.documents).filter(
    ([slug, team]) => owners.get(slug) !== team,
  );
  if (missing.length > 0) {
    throw new Error(
      `The database does not hold these documents with these owners (ingest data/company-docs first): ${missing
        .map(([slug, team]) => `${slug} (${team})`)
        .join(', ')}`,
    );
  }

  principalCache.clear(); // team ids change when the database is rebuilt between runs
  const config = loadRetrievalConfig();
  const limit = Math.max(...EVAL_KS);
  const entries: EntryResult[] = [];

  for (const entry of truth.entries) {
    const principal = await principalFor(entry.askingTeam);
    const started = Date.now();

    const retrieved = await retrieveSections(
      principal,
      { query: entry.question, limit },
      { config, audit: false, ...(deps.embedder ? { embedder: deps.embedder } : {}) },
    );
    const answer = await askQuestion(
      principal,
      { question: entry.question },
      {
        audit: false,
        ...(deps.embedder ? { embedder: deps.embedder } : {}),
        ...(deps.chat ? { chat: deps.chat } : {}),
      },
    );
    const checks = await checkCitations(principal, answer);

    const refs = retrieved.results.map((result) => ({
      documentSlug: result.citation.documentSlug,
      sectionTitle: result.citation.sectionTitle,
      content: result.content,
    }));
    entries.push({
      entry,
      retrieval: scoreRetrieval(entry, refs, EVAL_KS),
      retrieved: retrieved.results.map((result) => ({
        documentSlug: result.citation.documentSlug,
        sectionTitle: result.citation.sectionTitle,
        score: result.score,
      })),
      answer: scoreAnswer(entry, answer, checks),
      agent: {
        answer: answer.answer,
        answered: answer.answered,
        reason: answer.reason,
        citations: answer.citations.map((citation) => ({
          source: citation.source,
          documentSlug: citation.documentSlug,
          sectionTitle: citation.sectionTitle,
        })),
        citationChecks: checks,
      },
      seconds: (Date.now() - started) / 1000,
    });
    deps.onProgress?.(entries.length, truth.entries.length, entry);
  }

  const probes = await probeDirectAccess(truth);
  return {
    generatedAt: new Date().toISOString(),
    chatModel: env.OLLAMA_CHAT_MODEL,
    embeddingModel: env.OLLAMA_EMBEDDING_MODEL,
    retrievalMinScore: config.minScore,
    ks: EVAL_KS,
    documentsInDatabase: owners.size,
    entries,
    probes,
    retrieval: summarizeRetrieval(
      entries.map((e) => e.retrieval),
      EVAL_KS,
    ),
    answers: summarizeAnswers(entries.map((e) => e.answer)),
    access: summarizeAccess(probes),
  };
}
