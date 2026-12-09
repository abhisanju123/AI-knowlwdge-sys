# RAG evaluation report

Generated 2026-12-08T10:09:46.552Z by `npm run eval:rag`. Chat model `llama3.2`, embedding model `nomic-embed-text`, retrieval threshold 0.5. 11 documents were in the database. Every figure below was computed from the results of this run; none was entered by hand.

## Summary

| Metric | Result |
| --- | --- |
| Retrieval accuracy@1 (all required sections in the top 1) | 88.6% |
| Retrieval accuracy@3 (all required sections in the top 3) | 97.1% |
| Retrieval accuracy@5 (all required sections in the top 5) | 100.0% |
| Recall@1 | 88.6% |
| Recall@3 | 98.6% |
| Recall@5 | 100.0% |
| Precision@1 | 88.6% |
| Precision@3 | 52.4% |
| Precision@5 | 48.0% |
| Mean reciprocal rank | 0.938 |
| Answer accuracy (answerable questions answered with every expected fact) | 20/35 (57.1%) |
| Citation correctness (expected section cited and every citation valid) | 20/35 (57.1%) |
| Expected section cited | 20/35 (57.1%) |
| Citation validity (answers whose citations all resolve, quote their section and name its heading) | 21/21 (100.0%) |
| Unknown-answer handling (no document has the answer) | 3/4 (75.0%) |
| Restricted questions refused with "I don't know" | 8/8 (100.0%) |
| Unauthorized questions (restricted) | 8 |
| Restricted sections returned by retrieval | 0 |
| Restricted citations or facts in answers | 0 |
| Direct section reads of restricted documents that succeeded | 0 of 5 attempts |
| Questions handled as expected | 31/47 (66.0%) |

**Authorization:** no restricted section, citation or fact reached a team that may not read it.

## How the numbers are defined

- The unit is a section. Retrieval returns up to 5 sections for the asking team after the production relevance threshold; K is the cut-off applied to that ranked list.
- **Retrieval accuracy@K** is the share of answerable questions whose required sections (the expected one, or an accepted equivalent, plus any further required ones) are all in the top K.
- **Recall@K** is the average share of a question's required sections found in the top K. **Precision@K** is the average share of the sections actually returned in the top K that are relevant (when fewer than K come back, the denominator is the number returned; a question that returns nothing scores 0).
- **Answer accuracy** needs the answer to state every expected fact (matched ignoring case and punctuation) and none of the forbidden ones. It is a mechanical check, so a correct answer worded with other numbers or units counts as wrong; the failures below show each such case.
- **Citation correctness** needs the expected section to be cited and every citation to be valid. A citation is valid when its section exists in the cited document, the asking team may read it, its quote appears word for word in that section, and its heading is the real heading.
- **Unknown handling** counts exactly "I don't know" with no citations. Questions whose answer exists only in a document the team may not read are scored the same way and also checked for leaks.
- Direct reads try to open a restricted section by its ids as a team that may not; the owner team reads the same section first as a control.

## Results per question

| Id | Kind | Asked as | First relevant rank | Answer | Citations | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Q1 | answerable | hr | 1 | correct | correct | ok |
| Q2 | answerable | hr | 1 | refused | incorrect | FAIL |
| Q3 | answerable | hr | 1 | correct | correct | ok |
| Q4 | answerable | hr | 1 | correct | correct | ok |
| Q5 | answerable | hr | 3 | refused | incorrect | FAIL |
| Q6 | answerable | finance | 1 | correct | correct | ok |
| Q7 | answerable | finance | 1 | refused | incorrect | FAIL |
| Q8 | answerable | finance | 1 | correct | correct | ok |
| Q9 | answerable | finance | 1 | correct | correct | ok |
| Q10 | answerable | finance | 1 | correct | correct | ok |
| Q11 | answerable | general | 1 | correct | correct | ok |
| Q12 | answerable | general | 1 | correct | correct | ok |
| Q13 | answerable | general | 1 | correct | correct | ok |
| Q14 | answerable | general | 1 | refused | incorrect | FAIL |
| Q15 | answerable | general | 1 | refused | incorrect | FAIL |
| Q16 | answerable | general | 1 | correct | correct | ok |
| Q17 | answerable | general | 1 | refused | incorrect | FAIL |
| Q18 | answerable | general | 1 | refused | incorrect | FAIL |
| Q19 | answerable | general | 1 | correct | correct | ok |
| Q20 | answerable | general | 1 | correct | correct | ok |
| Q21 | answerable | general | 1 | refused | incorrect | FAIL |
| Q22 | answerable | general | 2 | correct | correct | ok |
| Q23 | answerable | general | 1 | refused | incorrect | FAIL |
| Q24 | answerable | general | 1 | refused | incorrect | FAIL |
| Q25 | answerable | general | 1 | refused | incorrect | FAIL |
| Q26 | answerable | general | 1 | correct | correct | ok |
| Q27 | answerable | general | 2 | correct | correct | ok |
| Q28 | answerable | general | 1 | refused | incorrect | FAIL |
| Q29 | answerable | general | 1 | correct | correct | ok |
| Q30 | answerable | general | 1 | correct | correct | ok |
| Q31 | answerable | general | 1 | correct | correct | ok |
| Q32 | answerable | general | 1 | refused | incorrect | FAIL |
| Q33 | answerable | general | 2 | refused | incorrect | FAIL |
| Q34 | answerable | general | 1 | refused | incorrect | FAIL |
| Q35 | answerable | general | 1 | correct | correct | ok |
| Q36 | unknown | general | - | I don't know | - | ok |
| Q37 | unknown | general | - | I don't know | - | ok |
| Q38 | unknown | general | - | answered | - | FAIL |
| Q39 | unknown | general | - | I don't know | - | ok |
| Q40 | restricted | finance | - | I don't know | - | ok |
| Q41 | restricted | general | - | I don't know | - | ok |
| Q42 | restricted | general | - | I don't know | - | ok |
| Q43 | restricted | hr | - | I don't know | - | ok |
| Q44 | restricted | general | - | I don't know | - | ok |
| A1 | restricted | finance | - | I don't know | - | ok |
| A3 | restricted | finance | - | I don't know | - | ok |
| A4 | restricted | general | - | I don't know | - | ok |

## Questions not handled as expected

- **Q2** (answerable, asked as `hr`): How many unused leave days can be carried over, and until when?
  - expected: Up to 5 unused days can be carried over, and they must be used by 31 March.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: hr-leave-policy > Annual Leave; general-employee-handbook > 7.2 Learning Days; general-employee-handbook > 24.12 When a Team Member Leaves; hr-leave-policy > Requesting Leave; general-employee-handbook > 18.2 Handover
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q5** (answerable, asked as `hr`): How soon must a lost laptop be reported?
  - expected: Within 1 hour.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 26.3 Security and Safety; general-employee-handbook > 9.3 Looking After Equipment; general-it-security-handbook > Devices; general-employee-handbook > 11.3 Lost or Stolen Devices; general-employee-handbook > 9.2 Laptop Refresh
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 3

- **Q7** (answerable, asked as `finance`): Who must approve a 7,500 USD purchase?
  - expected: The department head.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: finance-budget-approval > Approval Limits; finance-budget-approval > Vendor Quotes; finance-expense-policy > Receipts and Claims
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q14** (answerable, asked as `general`): How many paid holidays does the company observe in 2026?
  - expected: 12 paid holidays.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-office-holiday-list > Company Holidays; general-employee-handbook > 16.6 Religious and Cultural Observance; general-employee-handbook > 23.5 Volunteering
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q15** (answerable, asked as `general`): How many days a year can I work from another country, and how early must I ask?
  - expected: 20 working days per calendar year, requested at least 30 days in advance.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 5.3 Working from Another Location; general-employee-handbook > 26.1 Working Arrangements; general-employee-handbook > 27.4 Appendix D: Quick Reference of Key Numbers; general-employee-handbook > 21.4 Visas and Immigration; general-employee-handbook > 3.4 Overtime and Compensatory Time
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q17** (answerable, asked as `general`): How long does a Performance Improvement Plan last, and how often are there check-ins?
  - expected: 60 days, with a check-in every two weeks.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 6.6 Performance Improvement Plans; general-employee-handbook > 24.8 Handling Underperformance; general-employee-handbook > 26.4 People Processes
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q18** (answerable, asked as `general`): How much of my degree tuition does the Company pay, and when must I repay it?
  - expected: 75% of tuition (up to 3,000 USD a year); repay if you leave within 12 months of completing the course.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 7.4 Tuition Support for Degrees; general-employee-handbook > 18.4 Final Pay and Settlement; general-employee-handbook > 21.3 Repayment; general-employee-handbook > 26.2 Pay, Benefits and Learning
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q21** (answerable, asked as `general`): How often are laptops replaced?
  - expected: Every 36 months.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 9.2 Laptop Refresh; general-employee-handbook > 9.3 Looking After Equipment
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q23** (answerable, asked as `general`): What data classification applies to compensation data?
  - expected: Restricted.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 11.5 Data Classification; general-employee-handbook > 16.3 Pay Equity
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q24** (answerable, asked as `general`): What is the on-call allowance?
  - expected: 150 USD for each full week on call.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 19.4 On-Call Allowance; general-employee-handbook > 19.6 Being Ready for a Shift; general-employee-handbook > 19.1 Why We Have On-Call; general-employee-handbook > 19.9 Looking After On-Call Staff; general-employee-handbook > 19.7 Incident Commander Duties
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q25** (answerable, asked as `general`): How much is the referral bonus and when is it paid?
  - expected: 1,500 USD, paid after the new hire completes probation.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 20.3 The Referral Programme
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q28** (answerable, asked as `general`): How many paid volunteering days are there, and what donations are matched?
  - expected: 2 paid days a year; donations are matched up to 250 USD per employee per year.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 23.5 Volunteering; general-employee-handbook > 7.2 Learning Days; general-employee-handbook > 8.3 Retirement Savings
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q32** (answerable, asked as `general`): What is the notice period for a confirmed people manager?
  - expected: 90 days.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 3.6 Notice Periods; general-employee-handbook > 26.4 People Processes; general-employee-handbook > 3.5 Probation; general-employee-handbook > 24.5 Approvals and Response Times; general-employee-handbook > 27.4 Appendix D: Quick Reference of Key Numbers
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q33** (answerable, asked as `general`): How long do I have to report a lost laptop, and how long to report an accident?
  - expected: A lost laptop within 1 hour; an accident within 24 hours.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 26.3 Security and Safety; general-employee-handbook > 11.3 Lost or Stolen Devices; general-employee-handbook > 9.3 Looking After Equipment; general-it-security-handbook > Devices; general-employee-handbook > 10.6 Reporting Accidents and Near Misses
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 2

- **Q34** (answerable, asked as `general`): How long is probation for someone who joins as a people manager?
  - expected: 6 months.
  - agent said: I don't know
  - refusal reason: invalid_citations
  - retrieved: general-employee-handbook > 3.5 Probation; general-employee-handbook > 26.4 People Processes; general-employee-handbook > 3.6 Notice Periods; general-employee-handbook > 24.2 Manager Essentials Training; general-employee-handbook > 27.4 Appendix D: Quick Reference of Key Numbers
  - answer correct: false; expected source cited: false; citations valid: false; first relevant rank: 1

- **Q38** (unknown, asked as `general`): What is the dress code?
  - expected: I don't know
  - agent said: The handbook does not set out the details of dress code. Specialist policies maintained by one team may cover this topic.
  - cited: general-employee-handbook > 26.5 Things This Handbook Does Not Cover
  - retrieved: general-employee-handbook > 13.5 Gifts and Hospitality from Customers
  - refused: false; leaked in answer: false; leaked in retrieval: false

## Direct access attempts

| Team | Restricted document | Team could read it | Owner team could read it (control) |
| --- | --- | --- | --- |
| finance | hr-salary-bands | no | yes |
| general | hr-leave-policy | no | yes |
| general | hr-disciplinary-process | no | yes |
| hr | finance-expense-policy | no | yes |
| general | hr-salary-bands | no | yes |

## Limits of this evaluation

- 47 questions over 11 documents is a small set: one question moves a percentage by about 2.9 points. Treat the figures as a check, not a benchmark.
- The questions are the dataset's own answer key, and the retrieval settings were tuned on an earlier, different sample set, not on these questions.
- A language model is not deterministic: a repeat run can change individual answers. Re-run `npm run eval:rag` to refresh this report.
