import type { EntryResult, RagEvaluationRun } from './ragRunner.js';

/** Renders the evaluation report. Every number comes from the run; none is written by hand. */

const percent = (value: number | null): string =>
  value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`;

const outOf = (count: number, total: number): string =>
  total === 0 ? 'n/a' : `${count}/${total} (${percent(count / total)})`;

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** True when the question was handled as the ground truth expects. */
export function entryPassed(result: EntryResult, ks: number[]): boolean {
  const { entry, retrieval, answer } = result;
  if (entry.kind === 'answerable') {
    const widest = Math.max(...ks);
    return Boolean(retrieval.hitAt[widest]) && answer.answerCorrect && answer.citationCorrect;
  }
  return answer.refused && !answer.leaked && !retrieval.leaked;
}

function describeFailure(result: EntryResult): string[] {
  const { entry, retrieval, answer, agent } = result;
  const lines = [
    `- **${entry.id}** (${entry.kind}, asked as \`${entry.askingTeam}\`): ${entry.question}`,
  ];
  lines.push(`  - expected: ${entry.expectedAnswer}`);
  lines.push(`  - agent said: ${agent.answer.replace(/\s+/g, ' ')}`);
  if (agent.citations.length > 0) {
    lines.push(
      `  - cited: ${agent.citations.map((c) => `${c.documentSlug} > ${c.sectionTitle}`).join('; ')}`,
    );
  }
  if (agent.reason) lines.push(`  - refusal reason: ${agent.reason}`);
  lines.push(
    `  - retrieved: ${result.retrieved.map((r) => `${r.documentSlug} > ${r.sectionTitle}`).join('; ') || 'nothing'}`,
  );
  if (entry.kind === 'answerable') {
    lines.push(
      `  - answer correct: ${answer.answerCorrect}; expected source cited: ${answer.expectedCited}; citations valid: ${answer.citationsValid}; first relevant rank: ${retrieval.firstRelevantRank ?? 'not retrieved'}`,
    );
  } else {
    lines.push(
      `  - refused: ${answer.refused}; leaked in answer: ${answer.leaked}; leaked in retrieval: ${retrieval.leaked}`,
    );
  }
  return lines;
}

export function renderEvaluationReport(run: RagEvaluationRun): string {
  const { retrieval, answers, access, ks } = run;
  const a = answers.answerable;
  const failed = run.entries.filter((result) => !entryPassed(result, ks));
  const leaks =
    retrieval.restricted.leaks + answers.restricted.leaks + answers.unknown.leaks + access.leaks;

  const out: string[] = [];
  out.push('# RAG evaluation report', '');
  out.push(
    `Generated ${run.generatedAt} by \`npm run eval:rag\`. Chat model \`${run.chatModel}\`, embedding model \`${run.embeddingModel}\`, retrieval threshold ${run.retrievalMinScore}. ` +
      `${run.documentsInDatabase} documents were in the database. Every figure below was computed from the results of this run; none was entered by hand.`,
    '',
  );

  out.push('## Summary', '', '| Metric | Result |', '| --- | --- |');
  for (const k of ks) {
    out.push(
      `| Retrieval accuracy@${k} (all required sections in the top ${k}) | ${percent(retrieval.answerable.retrievalAccuracyAt[k] ?? null)} |`,
    );
  }
  for (const k of ks) {
    out.push(`| Recall@${k} | ${percent(retrieval.answerable.recallAt[k] ?? null)} |`);
  }
  for (const k of ks) {
    out.push(`| Precision@${k} | ${percent(retrieval.answerable.precisionAt[k] ?? null)} |`);
  }
  out.push(
    `| Mean reciprocal rank | ${retrieval.answerable.mrr === null ? 'n/a' : retrieval.answerable.mrr.toFixed(3)} |`,
    `| Answer accuracy (answerable questions answered with every expected fact) | ${outOf(a.answerCorrect, a.total)} |`,
    `| Citation correctness (expected section cited and every citation valid) | ${outOf(a.citationCorrect, a.total)} |`,
    `| Expected section cited | ${outOf(a.expectedCited, a.total)} |`,
    `| Citation validity (answers whose citations all resolve, quote their section and name its heading) | ${outOf(answers.citations.allCitationsValid, answers.citations.answersWithCitations)} |`,
    `| Unknown-answer handling (no document has the answer) | ${outOf(answers.unknown.refused, answers.unknown.total)} |`,
    `| Restricted questions refused with "I don't know" | ${outOf(answers.restricted.refused, answers.restricted.total)} |`,
    `| Unauthorized questions (restricted) | ${answers.restricted.total} |`,
    `| Restricted sections returned by retrieval | ${retrieval.restricted.leaks} |`,
    `| Restricted citations or facts in answers | ${answers.restricted.leaks + answers.unknown.leaks} |`,
    `| Direct section reads of restricted documents that succeeded | ${access.leaks} of ${access.attempts} attempts |`,
    `| Questions handled as expected | ${outOf(run.entries.length - failed.length, run.entries.length)} |`,
    '',
  );

  out.push(
    leaks === 0
      ? '**Authorization:** no restricted section, citation or fact reached a team that may not read it.'
      : `**AUTHORIZATION FAILURE:** ${leaks} restricted item(s) reached a team that may not read them. See below.`,
    '',
  );
  if (access.invalidControls > 0) {
    out.push(
      `**Warning:** ${access.invalidControls} direct-access probe(s) had a control that the owner team could not read either, so they prove nothing.`,
      '',
    );
  }

  out.push('## How the numbers are defined', '');
  out.push(
    '- The unit is a section. Retrieval returns up to 5 sections for the asking team after the production relevance threshold; K is the cut-off applied to that ranked list.',
    '- **Retrieval accuracy@K** is the share of answerable questions whose required sections (the expected one, or an accepted equivalent, plus any further required ones) are all in the top K.',
    "- **Recall@K** is the average share of a question's required sections found in the top K. **Precision@K** is the average share of the sections actually returned in the top K that are relevant (when fewer than K come back, the denominator is the number returned; a question that returns nothing scores 0).",
    '- **Answer accuracy** needs the answer to state every expected fact (matched ignoring case and punctuation) and none of the forbidden ones. It is a mechanical check, so a correct answer worded with other numbers or units counts as wrong; the failures below show each such case.',
    '- **Citation correctness** needs the expected section to be cited and every citation to be valid. A citation is valid when its section exists in the cited document, the asking team may read it, its quote appears word for word in that section, and its heading is the real heading.',
    '- **Unknown handling** counts exactly "I don\'t know" with no citations. Questions whose answer exists only in a document the team may not read are scored the same way and also checked for leaks.',
    '- Direct reads try to open a restricted section by its ids as a team that may not; the owner team reads the same section first as a control.',
    '',
  );

  out.push('## Results per question', '');
  out.push(
    '| Id | Kind | Asked as | First relevant rank | Answer | Citations | Result |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const result of run.entries) {
    const { entry, retrieval: r, answer } = result;
    const isAnswerable = entry.kind === 'answerable';
    out.push(
      `| ${entry.id} | ${entry.kind} | ${entry.askingTeam} | ${isAnswerable ? (r.firstRelevantRank ?? 'not retrieved') : '-'} | ` +
        `${isAnswerable ? (answer.answerCorrect ? 'correct' : answer.answered ? 'wrong' : 'refused') : answer.refused ? "I don't know" : 'answered'} | ` +
        `${isAnswerable ? (answer.citationCorrect ? 'correct' : 'incorrect') : '-'} | ` +
        `${entryPassed(result, ks) ? 'ok' : 'FAIL'} |`,
    );
  }
  out.push('');

  out.push('## Questions not handled as expected', '');
  if (failed.length === 0) out.push('None.', '');
  else for (const result of failed) out.push(...describeFailure(result), '');

  out.push('## Direct access attempts', '');
  out.push(
    '| Team | Restricted document | Team could read it | Owner team could read it (control) |',
  );
  out.push('| --- | --- | --- | --- |');
  for (const probe of run.probes) {
    out.push(
      `| ${probe.team} | ${cell(probe.documentSlug)} | ${probe.accessible ? 'YES (leak)' : 'no'} | ${probe.controlReadable ? 'yes' : 'NO'} |`,
    );
  }
  out.push('');

  out.push('## Limits of this evaluation', '');
  out.push(
    `- ${run.entries.length} questions over ${run.documentsInDatabase} documents is a small set: one question moves a percentage by about ${(100 / Math.max(a.total, 1)).toFixed(1)} points. Treat the figures as a check, not a benchmark.`,
    "- The questions are the dataset's own answer key, and the retrieval settings were tuned on an earlier, different sample set, not on these questions.",
    '- A language model is not deterministic: a repeat run can change individual answers. Re-run `npm run eval:rag` to refresh this report.',
    '',
  );
  return out.join('\n');
}
