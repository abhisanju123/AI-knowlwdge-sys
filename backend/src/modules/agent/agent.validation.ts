import { z } from 'zod';
import type { RetrievedSection } from '../retrieval/retrieval.types.js';
import type { AgentCitation, AnswerDraft, RefusalReason } from './agent.types.js';

/**
 * Everything here is a plain function of (model output, retrieved sections). The model's
 * output is treated as untrusted: nothing reaches the user unless it passes these checks.
 */

export const answerDraftSchema = z.object({
  answerable: z.boolean(),
  answer: z.string(),
  citations: z.array(z.object({ source: z.number().int(), quote: z.string() })),
});

export const rewriteSchema = z.object({ query: z.string() });

/** Parses a model reply as JSON of the given shape; null if it is not valid. */
export function parseModelJson<T>(raw: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Lower-case words separated by single spaces: punctuation, case and spacing do not matter. */
export function normalizeText(text: string): string {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
}

const MIN_QUOTE_WORDS = 2;

/** True when the quote appears word-for-word (ignoring case/punctuation) in the section text. */
export function isQuoteSupported(quote: string, sectionContent: string): boolean {
  const wanted = normalizeText(quote);
  if (wanted.split(' ').length < MIN_QUOTE_WORDS) return false;
  return ` ${normalizeText(sectionContent)} `.includes(` ${wanted} `);
}

/** Numbers as written ("25", "5,000", "1.5"), without thousands separators or trailing dots. */
function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
}

/** Words that carry no claim of their own. "yes", "no" and "not" are answers, not facts. */
const STOP_WORDS = new Set(
  `a an the and or but if then so of to in on at by for with from as into about over under up
  is are was were be been being am do does did done can could should would will shall may might must
  have has had it its this that these those there here i you we they he she them our your their my me
  what which who whom whose when where why how also than too very just only any all some such own same
  yes no not per via vs`
    .split(/\s+/)
    .filter(Boolean),
);

/** The words of a text that carry meaning, lower-cased and with a trailing plural "s" removed. */
export function contentTokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !STOP_WORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word));
}

/**
 * Share of the answer's content words that must occur in the sections it cites. Low on
 * purpose: a faithful paraphrase uses some words of its own, while an answer that talks about
 * something else entirely (or invents a "no" from silence) shares almost none.
 */
export const GROUNDING_FLOOR = 0.5;

/** Source markers such as "[1]" in the answer text. */
function markersIn(text: string): number[] {
  return [...text.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
}

export type ValidationResult =
  | { valid: true; citations: AgentCitation[] }
  | { valid: false; reason: RefusalReason; problems: string[] };

const DECLINES = /^\s*i\s+(do\s*n[o']?t|don'?t)\s+know\b/i;

/**
 * Checks a drafted answer against the sections it may be based on. `sections[i]` is the
 * section the model saw as source `[i + 1]`. A draft is valid only if ALL of these hold:
 *
 *  1. the model said the question is answerable and gave a non-empty answer,
 *  2. it cites at least one source,
 *  3. every cited source number refers to a section that was actually provided,
 *  4. every quote is an exact excerpt of the section it is attributed to,
 *  5. every `[n]` marker in the answer refers to a cited source,
 *  6. every number in the answer appears in a cited section (or in the question itself),
 *     which catches invented figures,
 *  7. at least GROUNDING_FLOOR of the answer's content words appear in the cited sections,
 *     which catches answers that are about something other than what they cite, and an answer
 *     with no content words at all (a bare "Yes") is rejected for the same reason.
 *
 * It cannot prove that an answer is *worded* faithfully (a wrong answer built from the cited
 * words would pass); that is what the verbatim quotes shown next to the answer, and the strict
 * prompt, are for.
 */
export function validateDraft(
  draft: AnswerDraft | null,
  sections: RetrievedSection[],
  question: string,
): ValidationResult {
  if (!draft) return { valid: false, reason: 'invalid_model_output', problems: ['unreadable'] };
  const answer = draft.answer.trim();
  if (!draft.answerable || answer === '' || DECLINES.test(answer)) {
    return { valid: false, reason: 'not_answerable', problems: ['model declined to answer'] };
  }

  const problems: string[] = [];
  if (draft.citations.length === 0) problems.push('no citations');

  const quotesBySource = new Map<number, string[]>();
  for (const { source, quote } of draft.citations) {
    const section = Number.isInteger(source) ? sections[source - 1] : undefined;
    if (!section) {
      problems.push(`citation refers to unknown source ${source}`);
    } else if (!isQuoteSupported(quote, section.content)) {
      problems.push(`quote for source ${source} is not in that section`);
    } else {
      quotesBySource.set(source, [...(quotesBySource.get(source) ?? []), quote.trim()]);
    }
  }
  const citedSources = new Set(draft.citations.map((citation) => citation.source));

  for (const marker of new Set(markersIn(answer))) {
    if (!citedSources.has(marker) || !quotesBySource.has(marker)) {
      problems.push(`marker [${marker}] is not backed by a valid citation`);
    }
  }

  const evidence = new Set(
    [...quotesBySource.keys()].flatMap((source) => numbersIn(sections[source - 1]!.content)),
  );
  const allowed = new Set([...evidence, ...numbersIn(question)]);
  const withoutMarkers = answer.replace(/\[\d+\]/g, ' ');
  for (const number of numbersIn(withoutMarkers)) {
    if (!allowed.has(number)) problems.push(`number ${number} is not in the cited sections`);
  }

  // The answer must be about what it cites. The question's own words do not count as
  // support, otherwise an answer could pass just by repeating the question back.
  const citedWords = new Set(
    [...quotesBySource.keys()].flatMap((source) => contentTokens(sections[source - 1]!.content)),
  );
  const answerWords = [...new Set(contentTokens(withoutMarkers))];
  if (answerWords.length === 0) {
    // A bare "Yes" or "No" states nothing that can be checked against the sources.
    problems.push('the answer states no fact that the cited sections can support');
  } else {
    const supported = answerWords.filter((word) => citedWords.has(word)).length;
    if (supported / answerWords.length < GROUNDING_FLOOR) {
      problems.push('the answer is not supported by the cited sections');
    }
  }

  if (problems.length > 0) return { valid: false, reason: 'invalid_citations', problems };

  const citations = [...quotesBySource.entries()]
    .sort(([a], [b]) => a - b)
    .map(([source, quotes]): AgentCitation => {
      const { citation } = sections[source - 1]!;
      return {
        source,
        documentId: citation.documentId,
        documentSlug: citation.documentSlug,
        documentName: citation.documentName,
        sectionId: citation.sectionId,
        sectionTitle: citation.sectionTitle,
        sectionPath: citation.sectionPath,
        version: citation.version,
        effectiveDate: citation.effectiveDate,
        pageStart: citation.pageStart,
        pageEnd: citation.pageEnd,
        quote: quotes[0]!,
      };
    });
  return { valid: true, citations };
}
