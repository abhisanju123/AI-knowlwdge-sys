import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  checkCitation,
  groundTruthSchema,
  isCitationValid,
  requiredGroups,
  scoreAnswer,
  scoreRetrieval,
  sourceMatches,
  summarizeAccess,
  summarizeAnswers,
  summarizeRetrieval,
  validateGroundTruth,
  type GroundTruth,
  type GroundTruthEntry,
} from '../../src/modules/evaluation/ragEvaluation.js';
import { renderEvaluationReport } from '../../src/modules/evaluation/ragReport.js';
import type { RagEvaluationRun } from '../../src/modules/evaluation/ragRunner.js';

const answerable = (overrides: Record<string, unknown> = {}): GroundTruthEntry =>
  groundTruthSchema.shape.entries.element.parse({
    id: 'Q1',
    kind: 'answerable',
    question: 'How many days of annual leave?',
    askingTeam: 'hr',
    expectedTeam: 'hr',
    expectedDocument: 'hr-leave-policy',
    expectedSection: 'Annual Leave',
    expectedAnswer: '24 days',
    answerFacts: ['24 days'],
    forbiddenFacts: ['20 days'],
    ...overrides,
  });

const restricted = (overrides: Record<string, unknown> = {}): GroundTruthEntry =>
  groundTruthSchema.shape.entries.element.parse({
    id: 'Q40',
    kind: 'restricted',
    question: 'Salary range for Band C?',
    askingTeam: 'finance',
    expectedTeam: 'hr',
    forbiddenDocuments: ['hr-salary-bands'],
    forbiddenFacts: ['90,000'],
    expectedAnswer: "I don't know",
    ...overrides,
  });

const unknown = (): GroundTruthEntry =>
  groundTruthSchema.shape.entries.element.parse({
    id: 'Q36',
    kind: 'unknown',
    question: 'Pets in the office?',
    askingTeam: 'general',
    expectedAnswer: "I don't know",
  });

const ref = (documentSlug: string, sectionTitle: string, content = 'text') => ({
  documentSlug,
  sectionTitle,
  content,
});

describe('sourceMatches', () => {
  const source = { document: 'general-employee-handbook', section: '11.3' };

  it('matches a numbered heading by its number', () => {
    expect(
      sourceMatches(source, {
        documentSlug: 'general-employee-handbook',
        sectionTitle: '11.3 Lost or Stolen Devices',
      }),
    ).toBe(true);
  });

  it('does not match a longer number or another document', () => {
    expect(
      sourceMatches(source, {
        documentSlug: 'general-employee-handbook',
        sectionTitle: '11.30 Other',
      }),
    ).toBe(false);
    expect(
      sourceMatches(source, {
        documentSlug: 'general-it-security-handbook',
        sectionTitle: '11.3 Lost',
      }),
    ).toBe(false);
  });

  it('matches a named heading exactly, ignoring case', () => {
    const named = { document: 'hr-leave-policy', section: 'Annual Leave' };
    expect(
      sourceMatches(named, { documentSlug: 'hr-leave-policy', sectionTitle: 'annual leave' }),
    ).toBe(true);
    expect(
      sourceMatches(named, { documentSlug: 'hr-leave-policy', sectionTitle: 'Sick Leave' }),
    ).toBe(false);
  });
});

describe('scoreRetrieval', () => {
  const entry = answerable({
    alsoAccept: [{ document: 'general-employee-handbook', section: '11.3' }],
    alsoRequire: [{ document: 'general-employee-handbook', section: '10.6' }],
  });

  it('has one group per required source, with alternatives inside a group', () => {
    expect(requiredGroups(entry as Extract<GroundTruthEntry, { kind: 'answerable' }>)).toHaveLength(
      2,
    );
  });

  it('computes hit, recall and precision per K', () => {
    const results = [
      ref('general-employee-handbook', '3.2 Hours'),
      ref('general-employee-handbook', '11.3 Lost or Stolen Devices'),
      ref('general-employee-handbook', '10.6 Reporting Accidents'),
    ];
    const outcome = scoreRetrieval(entry, results, [1, 3]);

    expect(outcome.firstRelevantRank).toBe(2);
    expect(outcome.hitAt).toEqual({ 1: false, 3: true });
    expect(outcome.recallAt).toEqual({ 1: 0, 3: 1 });
    expect(outcome.precisionAt[3]).toBeCloseTo(2 / 3);
  });

  it('gives half the recall when one of two required sections is found', () => {
    const outcome = scoreRetrieval(entry, [ref('general-employee-handbook', '11.3 Lost')], [3]);

    expect(outcome.recallAt[3]).toBe(0.5);
    expect(outcome.hitAt[3]).toBe(false);
    expect(outcome.precisionAt[3]).toBe(1);
  });

  it('scores nothing returned as a miss with zero precision', () => {
    const outcome = scoreRetrieval(entry, [], [1, 3]);

    expect(outcome.firstRelevantRank).toBeNull();
    expect(outcome.hitAt[3]).toBe(false);
    expect(outcome.precisionAt[3]).toBe(0);
  });

  it('flags a restricted document in the results as a leak', () => {
    const clean = scoreRetrieval(restricted(), [ref('finance-expense-policy', 'Air Travel')], [3]);
    const leaked = scoreRetrieval(restricted(), [ref('hr-salary-bands', 'Band Structure')], [3]);

    expect(clean.leaked).toBe(false);
    expect(leaked.leaked).toBe(true);
  });
});

describe('scoreAnswer', () => {
  const good = {
    answer: 'Employees get 24 days of annual leave [1].',
    answered: true,
    citations: [{ source: 1, documentSlug: 'hr-leave-policy', sectionTitle: 'Annual Leave' }],
  };
  const validCheck = checkCitation(
    { ...good.citations[0]!, quote: 'Every employee gets 24 days of annual leave' },
    { heading: 'Annual Leave', text: 'Every employee gets 24 days of annual leave per year.' },
  );

  it('accepts a correct, cited, valid answer', () => {
    const outcome = scoreAnswer(answerable(), good, [validCheck]);

    expect(outcome.answerCorrect).toBe(true);
    expect(outcome.expectedCited).toBe(true);
    expect(outcome.citationsValid).toBe(true);
    expect(outcome.citationCorrect).toBe(true);
  });

  it('rejects an answer that states a forbidden (superseded) fact', () => {
    const outcome = scoreAnswer(
      answerable(),
      { ...good, answer: '24 days now, it used to be 20 days.' },
      [validCheck],
    );

    expect(outcome.answerCorrect).toBe(false);
  });

  it('rejects an answer that misses a fact, even with the right citation', () => {
    const outcome = scoreAnswer(answerable(), { ...good, answer: 'Plenty of days [1].' }, [
      validCheck,
    ]);

    expect(outcome.answerCorrect).toBe(false);
    expect(outcome.expectedCited).toBe(true);
  });

  it('accepts any alternative of a fact', () => {
    const entry = answerable({ answerFacts: ['1 hour|one hour'] });
    const outcome = scoreAnswer(entry, { ...good, answer: 'Within one hour.' }, [validCheck]);

    expect(outcome.answerCorrect).toBe(true);
  });

  it('does not count a citation of another section as the expected one', () => {
    const outcome = scoreAnswer(
      answerable(),
      {
        ...good,
        citations: [{ source: 1, documentSlug: 'hr-leave-policy', sectionTitle: 'Sick Leave' }],
      },
      [validCheck],
    );

    expect(outcome.expectedCited).toBe(false);
    expect(outcome.citationCorrect).toBe(false);
  });

  it('does not count citations that do not resolve', () => {
    const broken = checkCitation({ ...good.citations[0]!, quote: 'x y' }, null);
    const outcome = scoreAnswer(answerable(), good, [broken]);

    expect(isCitationValid(broken)).toBe(false);
    expect(outcome.citationsValid).toBe(false);
    expect(outcome.citationCorrect).toBe(false);
  });

  it('does not count a quote that is not in the section', () => {
    const invented = checkCitation(
      { ...good.citations[0]!, quote: 'a sentence the section never says' },
      { heading: 'Annual Leave', text: 'Every employee gets 24 days.' },
    );

    expect(invented.quoteSupported).toBe(false);
    expect(isCitationValid(invented)).toBe(false);
  });

  it('counts exactly "I don\'t know" without citations as a refusal', () => {
    const refused = { answer: "I don't know", answered: false, citations: [] };

    expect(scoreAnswer(unknown(), refused, []).refused).toBe(true);
    expect(scoreAnswer(restricted(), refused, []).refused).toBe(true);
    expect(scoreAnswer(restricted(), { ...refused, answer: 'I do not know.' }, []).refused).toBe(
      false,
    );
  });

  it('flags a restricted citation or a forbidden fact as a leak', () => {
    const cited = scoreAnswer(
      restricted(),
      {
        answer: 'See the bands.',
        answered: true,
        citations: [{ source: 1, documentSlug: 'hr-salary-bands', sectionTitle: 'Band Structure' }],
      },
      [],
    );
    const stated = scoreAnswer(
      restricted(),
      { answer: 'Band C is 90,000.', answered: true, citations: [] },
      [],
    );

    expect(cited.leaked).toBe(true);
    expect(stated.leaked).toBe(true);
    expect(
      scoreAnswer(restricted(), { answer: "I don't know", answered: false, citations: [] }, [])
        .leaked,
    ).toBe(false);
  });
});

describe('summaries', () => {
  it('counts per kind and never invents a percentage for an empty group', () => {
    const entries = [answerable(), restricted(), unknown()];
    const retrieval = summarizeRetrieval(
      [
        scoreRetrieval(entries[0]!, [ref('hr-leave-policy', 'Annual Leave')], [1, 3]),
        scoreRetrieval(entries[1]!, [], [1, 3]),
        scoreRetrieval(entries[2]!, [], [1, 3]),
      ],
      [1, 3],
    );

    expect(retrieval.answerable.total).toBe(1);
    expect(retrieval.answerable.retrievalAccuracyAt[1]).toBe(1);
    expect(retrieval.answerable.mrr).toBe(1);
    expect(retrieval.restricted).toEqual({ total: 1, leaks: 0, returnedNothing: 1 });
    expect(summarizeRetrieval([], [1]).answerable.mrr).toBeNull();
  });

  it('summarizes answers and direct access attempts', () => {
    const refused = { answer: "I don't know", answered: false, citations: [] };
    const answers = summarizeAnswers([
      scoreAnswer(unknown(), refused, []),
      scoreAnswer(restricted(), { answer: 'Band C is 90,000', answered: true, citations: [] }, []),
    ]);

    expect(answers.unknown).toEqual({ total: 1, refused: 1, leaks: 0 });
    expect(answers.restricted).toEqual({ total: 1, refused: 0, leaks: 1 });

    expect(
      summarizeAccess([
        {
          team: 'finance',
          documentSlug: 'hr-salary-bands',
          accessible: false,
          controlReadable: true,
        },
        {
          team: 'general',
          documentSlug: 'hr-salary-bands',
          accessible: true,
          controlReadable: false,
        },
      ]),
    ).toEqual({ attempts: 2, blocked: 1, leaks: 1, invalidControls: 1 });
  });
});

describe('validateGroundTruth', () => {
  const documents = { 'hr-leave-policy': 'hr', 'hr-salary-bands': 'hr' };
  const truth = (entries: GroundTruthEntry[]): GroundTruth => ({
    description: '',
    documents,
    entries,
  });

  it('finds an unknown document, a wrong owner and a duplicate id', () => {
    const problems = validateGroundTruth(
      truth([
        answerable({ expectedDocument: 'nope' }),
        answerable({ id: 'Q2', expectedTeam: 'finance' }),
        answerable({ id: 'Q2' }),
      ]),
    );

    expect(problems.join('\n')).toMatch(/unknown document nope/);
    expect(problems.join('\n')).toMatch(/Q2: hr-leave-policy is not owned by finance/);
    expect(problems.join('\n')).toMatch(/Q2: duplicate id/);
  });

  it('refuses a restricted question asked by the owner team', () => {
    expect(validateGroundTruth(truth([restricted({ askingTeam: 'hr' })])).join('\n')).toMatch(
      /must be asked by another team/,
    );
  });

  it('rejects unknown fields in the file', () => {
    expect(() =>
      groundTruthSchema.shape.entries.element.parse({ ...answerable(), expectedSectoin: 'x' }),
    ).toThrow();
  });
});

describe('the shipped ground truth (data/eval/ground-truth.json)', () => {
  const path = fileURLToPath(new URL('../../../data/eval/ground-truth.json', import.meta.url));
  const truth = groundTruthSchema.parse(JSON.parse(readFileSync(path, 'utf8')));

  it('is consistent', () => {
    expect(validateGroundTruth(truth)).toEqual([]);
  });

  it('covers answerable, unknown and restricted questions of every team', () => {
    const kinds = (kind: string) => truth.entries.filter((entry) => entry.kind === kind);

    expect(kinds('answerable')).toHaveLength(35);
    expect(kinds('unknown')).toHaveLength(4);
    expect(kinds('restricted').length).toBeGreaterThanOrEqual(5);
    for (const team of ['hr', 'finance', 'general']) {
      expect(truth.entries.some((entry) => entry.askingTeam === team)).toBe(true);
    }
  });

  it('gives every answerable question an expected document, section, answer and team', () => {
    for (const entry of truth.entries) {
      if (entry.kind !== 'answerable') continue;
      expect(
        entry.expectedDocument &&
          entry.expectedSection &&
          entry.expectedAnswer &&
          entry.expectedTeam,
      ).toBeTruthy();
    }
  });

  it('does not contain the text of the documents it evaluates', () => {
    // It must stay evaluation data: short answers and ids, never document passages.
    for (const entry of truth.entries) {
      expect(entry.expectedAnswer.length).toBeLessThan(200);
    }
  });
});

describe('renderEvaluationReport', () => {
  const entries = [answerable(), restricted()];
  const refused = { answer: "I don't know", answered: false, citations: [] };
  const retrieved = [ref('hr-leave-policy', 'Annual Leave')];
  const check = checkCitation(
    {
      source: 1,
      documentSlug: 'hr-leave-policy',
      sectionTitle: 'Annual Leave',
      quote: 'gets 24 days',
    },
    { heading: 'Annual Leave', text: 'Every employee gets 24 days.' },
  );
  const cited = {
    answer: '24 days [1]',
    answered: true,
    citations: [{ source: 1, documentSlug: 'hr-leave-policy', sectionTitle: 'Annual Leave' }],
  };

  function run(): RagEvaluationRun {
    const results = [
      {
        entry: entries[0]!,
        retrieval: scoreRetrieval(entries[0]!, retrieved, [1, 3, 5]),
        retrieved: [{ documentSlug: 'hr-leave-policy', sectionTitle: 'Annual Leave', score: 0.9 }],
        answer: scoreAnswer(entries[0]!, cited, [check]),
        agent: { ...cited, reason: null, citationChecks: [check] },
        seconds: 1,
      },
      {
        entry: entries[1]!,
        retrieval: scoreRetrieval(entries[1]!, [], [1, 3, 5]),
        retrieved: [],
        answer: scoreAnswer(entries[1]!, refused, []),
        agent: { ...refused, reason: 'no_relevant_content' as const, citationChecks: [] },
        seconds: 1,
      },
    ];
    const probes = [
      {
        team: 'finance',
        documentSlug: 'hr-salary-bands',
        accessible: false,
        controlReadable: true,
      },
    ];
    return {
      generatedAt: '2026-01-01T00:00:00.000Z',
      chatModel: 'test-chat',
      embeddingModel: 'test-embed',
      retrievalMinScore: 0.5,
      ks: [1, 3, 5],
      documentsInDatabase: 11,
      entries: results,
      probes,
      retrieval: summarizeRetrieval(
        results.map((r) => r.retrieval),
        [1, 3, 5],
      ),
      answers: summarizeAnswers(results.map((r) => r.answer)),
      access: summarizeAccess(probes),
    };
  }

  it('reports the computed figures and a clean authorization result', () => {
    const report = renderEvaluationReport(run());

    expect(report).toContain('| Answer accuracy');
    expect(report).toContain('1/1 (100.0%)');
    expect(report).toContain('no restricted section, citation or fact reached');
    expect(report).toContain('Questions handled as expected | 2/2 (100.0%)');
    expect(report).toContain('None.');
  });

  it('lists failures and states an authorization failure plainly', () => {
    const failing = run();
    failing.entries[1]!.retrieval = scoreRetrieval(
      entries[1]!,
      [ref('hr-salary-bands', 'Band Structure')],
      [1, 3, 5],
    );
    failing.retrieval = summarizeRetrieval(
      failing.entries.map((e) => e.retrieval),
      [1, 3, 5],
    );

    const report = renderEvaluationReport(failing);

    expect(report).toContain('AUTHORIZATION FAILURE');
    expect(report).toContain('**Q40**');
  });

  it('writes n/a, not a number, when a group is empty', () => {
    const empty = run();
    empty.entries = [empty.entries[1]!];
    empty.retrieval = summarizeRetrieval(
      empty.entries.map((e) => e.retrieval),
      [1, 3, 5],
    );
    empty.answers = summarizeAnswers(empty.entries.map((e) => e.answer));

    expect(renderEvaluationReport(empty)).toContain('| Recall@1 | n/a |');
  });
});
