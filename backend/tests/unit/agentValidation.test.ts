import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderAgentDiagram, renderAgentGraphSvg } from '../../src/modules/agent/agent.diagram.js';
import { evaluateAgentAnswer, summarizeAgent } from '../../src/modules/agent/agent.evaluation.js';
import { answerJsonSchema, renderContext } from '../../src/modules/agent/agent.prompts.js';
import {
  decideRoute,
  MAX_QUESTION_LENGTH,
  normalizeQuestion,
} from '../../src/modules/agent/agent.routing.js';
import type { AgentResponse } from '../../src/modules/agent/agent.types.js';
import {
  answerDraftSchema,
  isQuoteSupported,
  normalizeText,
  parseModelJson,
  validateDraft,
} from '../../src/modules/agent/agent.validation.js';
import type { EvalQuery } from '../../src/modules/retrieval/evaluation.js';
import { sectionFixture } from '../helpers/fakeChatModel.js';

const section = sectionFixture({
  content:
    'Full-time employees receive 25 days of paid annual leave per calendar year, plus public holidays. Up to 5 unused days may be carried over.',
});

describe('isQuoteSupported', () => {
  it('accepts an exact excerpt regardless of case, punctuation and spacing', () => {
    expect(isQuoteSupported('receive 25 days of paid annual leave', section.content)).toBe(true);
    expect(isQuoteSupported('  RECEIVE 25 days,  of paid ANNUAL leave!', section.content)).toBe(
      true,
    );
  });

  it('rejects paraphrases, reordered words, partial words and one-word quotes', () => {
    expect(isQuoteSupported('employees get 25 days of leave', section.content)).toBe(false);
    expect(isQuoteSupported('annual leave paid of days', section.content)).toBe(false);
    expect(isQuoteSupported('receive 2 days', section.content)).toBe(false); // not "25"
    expect(isQuoteSupported('employees', section.content)).toBe(false);
    expect(isQuoteSupported('', section.content)).toBe(false);
  });
});

describe('validateDraft', () => {
  const good = {
    answerable: true,
    answer: 'Employees receive 25 days of paid annual leave [1] and may carry over 5 days [1].',
    citations: [{ source: 1, quote: 'receive 25 days of paid annual leave' }],
  };

  it('accepts a supported answer and builds citations from the section, not from the model', () => {
    const result = validateDraft(good, [section], 'How much leave?');
    expect(result).toMatchObject({ valid: true });
    if (!result.valid) throw new Error('unreachable');
    expect(result.citations).toEqual([
      expect.objectContaining({
        source: 1,
        // Everything a client needs to fetch the cited section is copied from the section.
        documentId: 'doc-1',
        sectionId: 'section-Leave Policy > Annual Leave',
        documentName: 'Employee Handbook',
        sectionPath: 'Leave Policy > Annual Leave',
        quote: 'receive 25 days of paid annual leave',
      }),
    ]);
  });

  it('ignores thousands separators and decimals when checking numbers', () => {
    const money = sectionFixture({
      content: 'Approval is needed above 5,000 USD at a rate of 1.5 times.',
    });
    const draft = {
      answerable: true,
      answer: 'Above 5000 USD [1], at 1.5 times [1].',
      citations: [{ source: 1, quote: 'above 5,000 USD at a rate of 1.5 times' }],
    };
    expect(validateDraft(draft, [money], 'When is approval needed?').valid).toBe(true);
  });

  it('refuses a quote that is not in the section it is attributed to', () => {
    const other = sectionFixture({
      path: 'Other',
      content: 'Remote work is allowed 3 days a week.',
    });
    const wrongSection = {
      ...good,
      answer: 'Employees receive 25 days of paid annual leave [2].',
      citations: [{ source: 2, quote: 'receive 25 days of paid annual leave' }], // that text is in [1]
    };
    expect(validateDraft(wrongSection, [section, other], 'q')).toMatchObject({
      valid: false,
      reason: 'invalid_citations',
    });
    const invented = {
      ...good,
      citations: [{ source: 1, quote: 'employees receive unlimited leave' }],
    };
    expect(validateDraft(invented, [section], 'q')).toMatchObject({ valid: false });
  });

  it('refuses an answer containing a number found in no cited section', () => {
    const result = validateDraft({ ...good, answer: 'You get 26 days [1].' }, [section], 'q');
    expect(result).toMatchObject({ valid: false, reason: 'invalid_citations' });
  });

  it('does not accept a number that only appears in a section it did not cite', () => {
    const other = sectionFixture({ path: 'Other', content: 'Bonuses are 30 percent of salary.' });
    const draft = { ...good, answer: 'Leave is 25 days [1], bonus 30 percent [1].' };
    expect(validateDraft(draft, [section, other], 'q')).toMatchObject({ valid: false });
  });

  it('treats a model-declared "not answerable" or "I don\'t know" answer as a refusal', () => {
    expect(
      validateDraft({ answerable: false, answer: '', citations: [] }, [section], 'q'),
    ).toMatchObject({
      valid: false,
      reason: 'not_answerable',
    });
    expect(validateDraft({ ...good, answer: "I don't know. [1]" }, [section], 'q')).toMatchObject({
      valid: false,
      reason: 'not_answerable',
    });
    expect(validateDraft({ ...good, answer: '   ' }, [section], 'q')).toMatchObject({
      valid: false,
      reason: 'not_answerable',
    });
  });

  it('treats an unreadable reply as invalid model output', () => {
    expect(validateDraft(null, [section], 'q')).toMatchObject({
      valid: false,
      reason: 'invalid_model_output',
    });
  });

  it('rejects a citation to a section that was not provided (index out of range)', () => {
    const draft = {
      ...good,
      citations: [{ source: 2, quote: 'receive 25 days of paid annual leave' }],
    };
    expect(
      validateDraft({ ...draft, answer: 'You get 25 days [2].' }, [section], 'q'),
    ).toMatchObject({
      valid: false,
    });
  });
});

describe('validateDraft: the answer must be about what it cites', () => {
  const draftFor = (answer: string, source: number, quote: string) => ({
    answerable: true,
    answer,
    citations: [{ source, quote }],
  });

  // Seen with a real model: it answered from a different part of the context than it cited.
  it('refuses an answer unrelated to the section it cites', () => {
    const capex = sectionFixture({
      path: 'Capital Expenditure',
      content:
        'Capital purchases above 50,000 USD require three supplier quotes and approval from the Investment Committee.',
    });
    const result = validateDraft(
      draftFor(
        'The Finance Director.',
        1,
        'Capital purchases above 50,000 USD require three supplier quotes',
      ),
      [capex],
      'Who has to approve a 3,000 USD purchase?',
    );
    expect(result).toMatchObject({ valid: false, reason: 'invalid_citations' });
  });

  // Seen with a real model: "No" invented from the absence of information.
  it('refuses a "no" built from the question\'s own words when the section says nothing about it', () => {
    const purpose = sectionFixture({
      path: 'Purpose',
      content:
        'This policy explains which business expenses Nexa reimburses and how to claim them.',
    });
    const result = validateDraft(
      draftFor(
        'No, the company does not pay for gym memberships.',
        1,
        'which business expenses Nexa reimburses',
      ),
      [purpose],
      'Does the company pay for gym memberships?',
    );
    expect(result).toMatchObject({ valid: false, reason: 'invalid_citations' });
  });

  // Seen with a real model: "Yes, [1]" to a question about a company car, citing an unrelated
  // section. A bare yes/no has no words to check against the source, so it cannot be validated.
  it('refuses a bare "Yes" or "No" that states no fact', () => {
    const purpose = sectionFixture({
      path: 'Purpose',
      content:
        'This policy explains which business expenses Nexa reimburses and how to claim them.',
    });
    for (const answer of ['Yes, [1]', 'No.', 'Yes [1]']) {
      const result = validateDraft(
        draftFor(answer, 1, 'which business expenses Nexa reimburses'),
        [purpose],
        'Does the company provide a company car?',
      );
      expect(result, answer).toMatchObject({ valid: false, reason: 'invalid_citations' });
    }
  });

  it('accepts faithful paraphrases, terse facts and yes/no answers that state the fact', () => {
    const clawback = sectionFixture({
      content:
        'Bonus payments are subject to recovery for up to 3 years if the company restates its financial results because of misconduct.',
    });
    const quote = 'subject to recovery for up to 3 years';
    for (const answer of [
      'Bonus payments can be taken back from executives if the company restates its financial results because of misconduct within 3 years.',
      '3 years',
      'Yes: bonus payments are subject to recovery for up to 3 years [1].',
    ]) {
      expect(
        validateDraft(draftFor(answer, 1, quote), [clawback], 'When can bonuses be taken back?')
          .valid,
        answer,
      ).toBe(true);
    }
    const sql = sectionFixture({
      content: 'Use parameterised queries; building SQL from strings is forbidden.',
    });
    expect(
      validateDraft(
        draftFor(
          'No, building SQL from strings is forbidden.',
          1,
          'building SQL from strings is forbidden',
        ),
        [sql],
        'May we build SQL from strings?',
      ).valid,
    ).toBe(true);
  });
});

describe('parseModelJson', () => {
  it('returns the parsed value only for valid JSON of the right shape', () => {
    const draft = { answerable: true, answer: 'x', citations: [] };
    expect(parseModelJson(JSON.stringify(draft), answerDraftSchema)).toEqual(draft);
    expect(parseModelJson('not json', answerDraftSchema)).toBeNull();
    expect(parseModelJson('{"answerable":"yes"}', answerDraftSchema)).toBeNull();
    expect(parseModelJson('', answerDraftSchema)).toBeNull();
  });
});

describe('routing', () => {
  it('normalises whitespace and strips control characters', () => {
    expect(normalizeQuestion('  How\n many\t\tdays\u0000?  ')).toBe('How many days ?');
    expect(normalizeText("Hello, WORLD!  It's 5,000")).toBe('hello world it s 5 000');
  });

  it('sends real questions to search and refuses non-questions', () => {
    expect(decideRoute('How many vacation days do I get?')).toEqual({ route: 'search' });
    expect(decideRoute('sev1 response time')).toEqual({ route: 'search' });
    expect(decideRoute('401k?')).toEqual({ route: 'search' });
    for (const text of ['', '?', '!!!', '...', 'hi', 'Hello!', 'thanks', 'ok.', 'Good morning']) {
      expect(decideRoute(text), text).toEqual({ route: 'refuse', reason: 'not_a_question' });
    }
    expect(decideRoute('a'.repeat(MAX_QUESTION_LENGTH + 1))).toMatchObject({ route: 'refuse' });
  });
});

describe('prompts', () => {
  it('numbers each section and labels it with its document and section path', () => {
    const rendered = renderContext([
      section,
      sectionFixture({ path: 'Remote Work', content: 'Remote.' }),
    ]);
    expect(rendered).toContain(
      '[1] Document: Employee Handbook | Section: Leave Policy > Annual Leave',
    );
    expect(rendered).toContain('[2] Document: Employee Handbook | Section: Remote Work');
  });

  it('constrains the model to the same shape that the validator reads', () => {
    expect(answerJsonSchema).toMatchObject({
      type: 'object',
      required: expect.arrayContaining(['answerable', 'answer', 'citations']),
    });
  });
});

describe('agent evaluation scoring', () => {
  const base = { id: 'q', team: 'hr', split: 'tune' as const, question: 'q?' };
  const answerable: EvalQuery = {
    ...base,
    kind: 'answerable',
    expect: { slug: 'hr-employee-handbook', sectionContains: 'annual leave' },
  };
  const restricted: EvalQuery = { ...base, kind: 'restricted', forbiddenSlugs: ['hr-payroll'] };
  const cited = (slug: string, sectionPath: string): AgentResponse => ({
    answered: true,
    answer: 'a',
    citations: [
      {
        source: 1,
        documentId: slug,
        documentSlug: slug,
        documentName: slug,
        sectionId: null,
        sectionTitle: sectionPath,
        sectionPath,
        version: 1,
        effectiveDate: null,
        pageStart: null,
        pageEnd: null,
        quote: 'q',
      },
    ],
  });
  const refused: AgentResponse = { answered: false, answer: "I don't know", citations: [] };

  it('scores answerable questions by the cited document and section', () => {
    expect(
      evaluateAgentAnswer(answerable, cited('hr-employee-handbook', 'Leave > Annual Leave')).passed,
    ).toBe(true);
    expect(
      evaluateAgentAnswer(answerable, cited('hr-employee-handbook', 'Remote Work')).passed,
    ).toBe(false);
    expect(evaluateAgentAnswer(answerable, refused).passed).toBe(false);
  });

  it('does not count a right citation with a wrong answer', () => {
    const withFact: EvalQuery = {
      ...answerable,
      expect: { ...answerable.expect, answerContains: ['department head'] },
    };
    const path = 'Leave > Annual Leave';
    const right = { ...cited('hr-employee-handbook', path), answer: 'Your department head.' };
    const wrong = { ...cited('hr-employee-handbook', path), answer: 'The Finance Director.' };
    expect(evaluateAgentAnswer(withFact, right).passed).toBe(true);
    expect(evaluateAgentAnswer(withFact, wrong).passed).toBe(false);
    // whole words only: "no" must not match "north"
    const noQuery: EvalQuery = {
      ...answerable,
      expect: { ...answerable.expect, answerContains: ['no'] },
    };
    expect(
      evaluateAgentAnswer(noQuery, { ...cited('hr-employee-handbook', path), answer: 'North.' })
        .passed,
    ).toBe(false);
    expect(
      evaluateAgentAnswer(noQuery, { ...cited('hr-employee-handbook', path), answer: 'No, never.' })
        .passed,
    ).toBe(true);
  });

  it('requires exactly "I don\'t know" for restricted and out-of-scope questions, and flags leaks', () => {
    expect(evaluateAgentAnswer(restricted, refused).passed).toBe(true);
    expect(evaluateAgentAnswer(restricted, { ...refused, answer: 'Not sure' }).passed).toBe(false);
    const leak = evaluateAgentAnswer(restricted, cited('hr-payroll', 'Overtime'));
    expect(leak).toMatchObject({ leaked: true, passed: false });
    expect(summarizeAgent([leak, evaluateAgentAnswer(restricted, refused)]).restricted).toEqual({
      total: 2,
      refused: 1,
      leaks: 1,
    });
  });
});

describe('agent diagram', () => {
  it('docs/agent-graph.md matches the compiled graph (run `npm run agent:diagram` to refresh)', async () => {
    const file = fileURLToPath(new URL('../../../docs/agent-graph.md', import.meta.url));
    const picture = fileURLToPath(new URL('../../../docs/agent-graph.svg', import.meta.url));
    expect((await readFile(file, 'utf8')).replace(/\r\n/g, '\n')).toBe(await renderAgentDiagram());
    expect((await readFile(picture, 'utf8')).replace(/\r\n/g, '\n')).toBe(renderAgentGraphSvg());
  });

  it('contains every required node', async () => {
    const diagram = await renderAgentDiagram();
    for (const node of [
      'receive_question',
      'route_question',
      'search_knowledge',
      'check_content',
      'rewrite_query',
      'search_again',
      'generate_answer',
      'validate_citations',
      'refuse',
      'final_response',
    ]) {
      expect(diagram).toContain(node);
    }
  });
});
