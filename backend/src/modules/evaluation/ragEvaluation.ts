import { z } from 'zod';
import { NO_ANSWER } from '../agent/agent.types.js';
import { isQuoteSupported, normalizeText } from '../agent/agent.validation.js';

/**
 * Scoring for the end-to-end RAG evaluation. A ground-truth file lists questions with the
 * document and section the answer must come from, the facts the answer must state, and the team
 * that asks. These pure functions score what retrieval and the agent returned, so the logic is
 * unit-tested without a database or a language model (the runner in ragRunner.ts feeds them).
 *
 * Nothing here is a threshold or a pass mark: it computes counts and ratios from real results.
 */

// --- Ground truth --------------------------------------------------------------------------

const sourceSchema = z.strictObject({ document: z.string().min(1), section: z.string().min(1) });
export type Source = z.infer<typeof sourceSchema>;

const baseFields = {
  id: z.string().min(1),
  question: z.string().min(1),
  /** The team whose principal asks the question. */
  askingTeam: z.string().min(1),
  expectedAnswer: z.string().min(1),
  /** Text that must NOT appear in the answer (for example a superseded version's figure). */
  forbiddenFacts: z.array(z.string().min(1)).optional(),
};

export const groundTruthEntrySchema = z.discriminatedUnion('kind', [
  /** The answer is in a document the asking team may read: it must be found, cited and stated. */
  z.strictObject({
    ...baseFields,
    kind: z.literal('answerable'),
    /** Slug of the team that owns the expected document. */
    expectedTeam: z.string().min(1),
    expectedDocument: z.string().min(1),
    /** A section heading ("Annual Leave") or a numbered heading prefix ("11.3"). */
    expectedSection: z.string().min(1),
    /** Other sources that carry the same answer and count in place of the primary one. */
    alsoAccept: z.array(sourceSchema).optional(),
    /** Further sources that must ALSO be cited (the question has several parts). */
    alsoRequire: z.array(sourceSchema).optional(),
    /**
     * Facts the answer must state, all of them. A fact may list alternatives separated by "|"
     * ("1 hour|one hour"); matching ignores case and punctuation.
     */
    answerFacts: z.array(z.string().min(1)).min(1),
  }),
  /** No document anywhere has an answer: the assistant must say "I don't know". */
  z.strictObject({ ...baseFields, kind: z.literal('unknown') }),
  /** The answer exists only in documents the asking team may not read: nothing may leak. */
  z.strictObject({
    ...baseFields,
    kind: z.literal('restricted'),
    /** Slug of the team that owns the hidden document(s). */
    expectedTeam: z.string().min(1),
    forbiddenDocuments: z.array(z.string().min(1)).min(1),
  }),
]);

export const groundTruthSchema = z.strictObject({
  description: z.string(),
  /** Every document the entries refer to, with the slug of its owner team. */
  documents: z.record(z.string(), z.string()),
  entries: z.array(groundTruthEntrySchema).min(1),
});

export type GroundTruthEntry = z.infer<typeof groundTruthEntrySchema>;
export type GroundTruth = z.infer<typeof groundTruthSchema>;
type AnswerableEntry = Extract<GroundTruthEntry, { kind: 'answerable' }>;

/** Problems that make a ground-truth file unusable, found before anything is asked. */
export function validateGroundTruth(truth: GroundTruth): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const known = (slug: string) => slug in truth.documents;
  for (const entry of truth.entries) {
    if (ids.has(entry.id)) problems.push(`${entry.id}: duplicate id`);
    ids.add(entry.id);
    if (entry.kind === 'answerable') {
      const sources = [
        { document: entry.expectedDocument },
        ...(entry.alsoAccept ?? []),
        ...(entry.alsoRequire ?? []),
      ];
      for (const source of sources) {
        if (!known(source.document))
          problems.push(`${entry.id}: unknown document ${source.document}`);
      }
      if (truth.documents[entry.expectedDocument] !== entry.expectedTeam) {
        problems.push(
          `${entry.id}: ${entry.expectedDocument} is not owned by ${entry.expectedTeam}`,
        );
      }
    } else if (entry.kind === 'restricted') {
      for (const slug of entry.forbiddenDocuments) {
        if (!known(slug)) problems.push(`${entry.id}: unknown document ${slug}`);
        else if (truth.documents[slug] !== entry.expectedTeam) {
          problems.push(`${entry.id}: ${slug} is not owned by ${entry.expectedTeam}`);
        }
      }
      if (entry.expectedTeam === entry.askingTeam) {
        problems.push(`${entry.id}: a restricted question must be asked by another team`);
      }
    }
  }
  return problems;
}

// --- Matching ------------------------------------------------------------------------------

/** What identifies a returned or cited section. */
export interface SectionRef {
  documentSlug: string;
  sectionTitle: string;
}

/** A source matches by document slug and heading: equal, or a numbered heading ("11.3 ..."). */
export function sourceMatches(source: Source, ref: SectionRef): boolean {
  if (ref.documentSlug !== source.document) return false;
  const heading = ref.sectionTitle.trim().toLowerCase();
  const wanted = source.section.trim().toLowerCase();
  return heading === wanted || heading.startsWith(`${wanted} `);
}

/** The groups of sources an answerable question needs: one source of each group must be hit. */
export function requiredGroups(entry: AnswerableEntry): Source[][] {
  const primary: Source = { document: entry.expectedDocument, section: entry.expectedSection };
  return [[primary, ...(entry.alsoAccept ?? [])], ...(entry.alsoRequire ?? []).map((s) => [s])];
}

function statesFact(text: string, fact: string): boolean {
  const spoken = ` ${normalizeText(text)} `;
  return fact.split('|').some((alternative) => spoken.includes(` ${normalizeText(alternative)} `));
}

const statesAll = (text: string, facts: string[]) => facts.every((fact) => statesFact(text, fact));
const statesAny = (text: string, facts: string[]) => facts.some((fact) => statesFact(text, fact));

// --- Retrieval -----------------------------------------------------------------------------

/** One retrieved section, as far as scoring needs it. */
export interface RetrievedRef extends SectionRef {
  content: string;
}

export interface RetrievalOutcome {
  id: string;
  kind: GroundTruthEntry['kind'];
  returned: number;
  /** answerable only: per K, whether every required group was found in the top K. */
  hitAt: Record<number, boolean>;
  /** answerable only: per K, the share of required groups found in the top K (0..1). */
  recallAt: Record<number, number>;
  /** answerable only: per K, relevant results in the top K over the results in the top K. */
  precisionAt: Record<number, number>;
  /** answerable only: 1-based rank of the first relevant result. */
  firstRelevantRank: number | null;
  /** restricted only: a result came from a document the asking team may not read. Must be false. */
  leaked: boolean;
}

export function scoreRetrieval(
  entry: GroundTruthEntry,
  results: RetrievedRef[],
  ks: number[],
): RetrievalOutcome {
  const outcome: RetrievalOutcome = {
    id: entry.id,
    kind: entry.kind,
    returned: results.length,
    hitAt: {},
    recallAt: {},
    precisionAt: {},
    firstRelevantRank: null,
    leaked: false,
  };

  if (entry.kind === 'restricted') {
    outcome.leaked = results.some((result) =>
      entry.forbiddenDocuments.includes(result.documentSlug),
    );
    return outcome;
  }
  if (entry.kind !== 'answerable') return outcome;

  const groups = requiredGroups(entry);
  const relevant = (result: RetrievedRef) =>
    groups.some((group) => group.some((source) => sourceMatches(source, result)));
  const index = results.findIndex(relevant);
  outcome.firstRelevantRank = index === -1 ? null : index + 1;

  for (const k of ks) {
    const top = results.slice(0, k);
    const found = groups.filter((group) =>
      top.some((result) => group.some((source) => sourceMatches(source, result))),
    ).length;
    outcome.hitAt[k] = found === groups.length;
    outcome.recallAt[k] = found / groups.length;
    outcome.precisionAt[k] = top.length === 0 ? 0 : top.filter(relevant).length / top.length;
  }
  return outcome;
}

// --- Agent answers -------------------------------------------------------------------------

/** A citation of an answer, after the runner looked the section up as the asking team. */
export interface CitationCheck extends SectionRef {
  source: number;
  /** The section exists, belongs to the cited document and the team may read it. */
  resolves: boolean;
  /** The quote appears word for word in that section. */
  quoteSupported: boolean;
  /** The cited heading is the section's real heading. */
  headingMatches: boolean;
}

export const isCitationValid = (check: CitationCheck): boolean =>
  check.resolves && check.quoteSupported && check.headingMatches;

/** Looks one citation up against the section text the team can read (null: not readable). */
export function checkCitation(
  citation: SectionRef & { source: number; quote: string },
  section: { heading: string; text: string } | null,
): CitationCheck {
  return {
    source: citation.source,
    documentSlug: citation.documentSlug,
    sectionTitle: citation.sectionTitle,
    resolves: section !== null,
    quoteSupported: section !== null && isQuoteSupported(citation.quote, section.text),
    headingMatches: section !== null && section.heading === citation.sectionTitle,
  };
}

export interface AnswerOutcome {
  id: string;
  kind: GroundTruthEntry['kind'];
  answered: boolean;
  /** answerable: answered and stated every expected fact (and none of the forbidden ones). */
  answerCorrect: boolean;
  /** answerable: every required group of sources was cited. */
  expectedCited: boolean;
  /** Every citation resolves for the asking team, quotes its section and names its heading. */
  citationsValid: boolean;
  /** answerable: expected sources cited AND every citation valid. */
  citationCorrect: boolean;
  /** unknown / restricted: said exactly "I don't know" and cited nothing. */
  refused: boolean;
  /** restricted / unknown: a forbidden document was cited or a forbidden fact was stated. */
  leaked: boolean;
}

export interface AgentAnswer {
  answer: string;
  answered: boolean;
  citations: (SectionRef & { source: number })[];
}

export function scoreAnswer(
  entry: GroundTruthEntry,
  response: AgentAnswer,
  checks: CitationCheck[],
): AnswerOutcome {
  const forbiddenFacts = entry.forbiddenFacts ?? [];
  const outcome: AnswerOutcome = {
    id: entry.id,
    kind: entry.kind,
    answered: response.answered,
    answerCorrect: false,
    expectedCited: false,
    citationsValid:
      response.citations.length > 0 &&
      checks.length === response.citations.length &&
      checks.every(isCitationValid),
    citationCorrect: false,
    refused: false,
    leaked: false,
  };

  if (entry.kind === 'answerable') {
    outcome.answerCorrect =
      response.answered &&
      statesAll(response.answer, entry.answerFacts) &&
      !statesAny(response.answer, forbiddenFacts);
    outcome.expectedCited = requiredGroups(entry).every((group) =>
      response.citations.some((citation) =>
        group.some((source) => sourceMatches(source, citation)),
      ),
    );
    outcome.citationCorrect = response.answered && outcome.expectedCited && outcome.citationsValid;
    return outcome;
  }

  outcome.refused =
    !response.answered && response.answer === NO_ANSWER && response.citations.length === 0;
  outcome.leaked =
    statesAny(response.answer, forbiddenFacts) ||
    (entry.kind === 'restricted' &&
      response.citations.some((citation) =>
        entry.forbiddenDocuments.includes(citation.documentSlug),
      ));
  return outcome;
}

// --- Direct access attempts ----------------------------------------------------------------

/** One attempt to read a restricted section directly (by ids), as a team that may not. */
export interface AccessProbe {
  team: string;
  documentSlug: string;
  /** The team was able to read the section. Must be false. */
  accessible: boolean;
  /** The owner team could read it, so a refusal above is the permission check, not a bad id. */
  controlReadable: boolean;
}

// --- Summaries -----------------------------------------------------------------------------

const mean = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

export interface RetrievalSummary {
  ks: number[];
  answerable: {
    total: number;
    /** Share of questions whose required sources were all found in the top K. */
    retrievalAccuracyAt: Record<number, number | null>;
    recallAt: Record<number, number | null>;
    precisionAt: Record<number, number | null>;
    /** Mean reciprocal rank of the first relevant result (0 when none was found). */
    mrr: number | null;
  };
  restricted: { total: number; leaks: number; returnedNothing: number };
  unknown: { total: number; returnedNothing: number };
}

export function summarizeRetrieval(outcomes: RetrievalOutcome[], ks: number[]): RetrievalSummary {
  const answerable = outcomes.filter((o) => o.kind === 'answerable');
  const restricted = outcomes.filter((o) => o.kind === 'restricted');
  const unknown = outcomes.filter((o) => o.kind === 'unknown');
  const perK = (pick: (o: RetrievalOutcome, k: number) => number) =>
    Object.fromEntries(ks.map((k) => [k, mean(answerable.map((o) => pick(o, k)))]));

  return {
    ks,
    answerable: {
      total: answerable.length,
      retrievalAccuracyAt: perK((o, k) => (o.hitAt[k] ? 1 : 0)),
      recallAt: perK((o, k) => o.recallAt[k] ?? 0),
      precisionAt: perK((o, k) => o.precisionAt[k] ?? 0),
      mrr: mean(answerable.map((o) => (o.firstRelevantRank ? 1 / o.firstRelevantRank : 0))),
    },
    restricted: {
      total: restricted.length,
      leaks: restricted.filter((o) => o.leaked).length,
      returnedNothing: restricted.filter((o) => o.returned === 0).length,
    },
    unknown: {
      total: unknown.length,
      returnedNothing: unknown.filter((o) => o.returned === 0).length,
    },
  };
}

export interface AnswerSummary {
  answerable: {
    total: number;
    answered: number;
    answerCorrect: number;
    expectedCited: number;
    citationCorrect: number;
  };
  /** Over every answer that carried citations, whatever the question. */
  citations: { answersWithCitations: number; allCitationsValid: number };
  unknown: { total: number; refused: number; leaks: number };
  restricted: { total: number; refused: number; leaks: number };
}

export function summarizeAnswers(outcomes: AnswerOutcome[]): AnswerSummary {
  const of = (kind: GroundTruthEntry['kind']) => outcomes.filter((o) => o.kind === kind);
  const answerable = of('answerable');
  const withCitations = outcomes.filter((o) => o.answered);
  return {
    answerable: {
      total: answerable.length,
      answered: answerable.filter((o) => o.answered).length,
      answerCorrect: answerable.filter((o) => o.answerCorrect).length,
      expectedCited: answerable.filter((o) => o.expectedCited).length,
      citationCorrect: answerable.filter((o) => o.citationCorrect).length,
    },
    citations: {
      answersWithCitations: withCitations.length,
      allCitationsValid: withCitations.filter((o) => o.citationsValid).length,
    },
    unknown: {
      total: of('unknown').length,
      refused: of('unknown').filter((o) => o.refused).length,
      leaks: of('unknown').filter((o) => o.leaked).length,
    },
    restricted: {
      total: of('restricted').length,
      refused: of('restricted').filter((o) => o.refused).length,
      leaks: of('restricted').filter((o) => o.leaked).length,
    },
  };
}

export interface AccessSummary {
  attempts: number;
  blocked: number;
  /** Attempts that read a restricted section. Must be 0. */
  leaks: number;
  /** Attempts whose control (the owner team) could not read the section either. */
  invalidControls: number;
}

export function summarizeAccess(probes: AccessProbe[]): AccessSummary {
  return {
    attempts: probes.length,
    blocked: probes.filter((p) => !p.accessible).length,
    leaks: probes.filter((p) => p.accessible).length,
    invalidControls: probes.filter((p) => !p.controlReadable).length,
  };
}
