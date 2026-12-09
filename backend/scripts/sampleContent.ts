/**
 * Content of the fictional sample documents (a made-up company, "Nexa"). Everything here is
 * invented for development and tests; no real policies or personal data.
 */
export type Block =
  | { type: 'h1' | 'h2'; text: string }
  | { type: 'p'; text: string }
  | { type: 'li'; text: string };

export type SampleFormat = 'md' | 'txt' | 'docx' | 'pdf';

export interface SampleDocument {
  file: string;
  format: SampleFormat;
  title: string;
  /** Requested slug; the final slug is namespaced with the owner team ("hr-employee-handbook"). */
  slug: string;
  category: 'policy' | 'handbook' | 'runbook' | 'finance' | 'other';
  visibility: 'company' | 'restricted';
  ownerTeam: 'hr' | 'finance' | 'engineering';
  sharedWith: string[];
  effectiveDate: string;
  blocks: Block[];
}

const h1 = (text: string): Block => ({ type: 'h1', text });
const h2 = (text: string): Block => ({ type: 'h2', text });
const p = (text: string): Block => ({ type: 'p', text });
const li = (text: string): Block => ({ type: 'li', text });

export const SAMPLE_DOCUMENTS: SampleDocument[] = [
  {
    file: 'hr/employee-handbook.md',
    format: 'md',
    title: 'Employee Handbook',
    slug: 'employee-handbook',
    category: 'handbook',
    visibility: 'company',
    ownerTeam: 'hr',
    sharedWith: [],
    effectiveDate: '2026-01-01',
    blocks: [
      p('Effective Date: 1 January 2026'),
      h1('Welcome to Nexa'),
      p(
        'This handbook describes what you can expect from Nexa and what Nexa expects from you. It applies to all full-time and part-time employees. Questions about this handbook go to the HR team.',
      ),
      h1('Working Hours'),
      p(
        'The standard working week is 40 hours, Monday to Friday. Core collaboration hours are 10:00 to 15:00 local time; outside these hours you may schedule your day flexibly with your manager.',
      ),
      h1('Leave Policy'),
      h2('Annual Leave'),
      p(
        'Full-time employees receive 25 days of paid annual leave per calendar year, plus public holidays. Up to 5 unused days may be carried over into the next year and must be used by 31 March.',
      ),
      h2('Sick Leave'),
      p(
        'Employees receive up to 10 paid sick days per year. A medical certificate is required for absences longer than 3 consecutive working days. Please notify your manager before the start of your working day.',
      ),
      h2('Parental Leave'),
      p(
        'Primary caregivers receive 16 weeks of fully paid parental leave. Secondary caregivers receive 6 weeks of fully paid leave. Leave may be taken in one block or split into two blocks within 12 months of the birth or adoption.',
      ),
      h1('Remote Work'),
      p(
        'Employees may work remotely up to 3 days per week with manager approval. Fully remote arrangements require written approval from HR. Remote employees must use the company VPN when accessing internal systems.',
      ),
      h1('Code of Conduct'),
      p(
        'We treat each other with respect. Harassment, discrimination and retaliation are never tolerated. Concerns can be raised with your manager, with HR, or anonymously through the Ethics Hotline.',
      ),
    ],
  },
  {
    file: 'hr/hr-payroll-procedures.docx',
    format: 'docx',
    title: 'HR Payroll Procedures',
    slug: 'hr-payroll-procedures',
    category: 'policy',
    visibility: 'restricted',
    ownerTeam: 'hr',
    sharedWith: [],
    effectiveDate: '2026-02-01',
    blocks: [
      p('Effective Date: 1 February 2026'),
      p('Confidential: HR use only.'),
      h1('Payroll Calendar'),
      p(
        'Salaries are paid on the last working day of each month. Payroll data must be submitted to the finance system by the 20th of the month. Late submissions are paid in the next cycle unless the CFO approves an off-cycle payment.',
      ),
      h1('Salary Adjustments'),
      h2('Annual Review'),
      p(
        'Salary reviews take place in April. Budget for merit increases is set by Finance; typical merit increases range from 2 percent to 6 percent depending on performance rating.',
      ),
      h2('Promotions'),
      p(
        'Promotion-related salary changes take effect on the first day of the month following approval. Increases above 15 percent require approval from the Head of HR.',
      ),
      h1('Overtime'),
      p(
        'Overtime must be approved in advance by the line manager. Approved overtime is paid at 1.5 times the hourly rate on weekdays and 2 times on Sundays and public holidays.',
      ),
      h1('Payroll Corrections'),
      li('Report errors to payroll@nexa.example within 5 working days of receiving the payslip.'),
      li('Underpayments are corrected in the next payroll run.'),
      li(
        'Overpayments are recovered over no more than 3 months, and never without written notice.',
      ),
    ],
  },
  {
    file: 'hr/executive-compensation-policy.pdf',
    format: 'pdf',
    title: 'Executive Compensation Policy',
    slug: 'executive-compensation-policy',
    category: 'policy',
    visibility: 'restricted',
    ownerTeam: 'hr',
    sharedWith: ['finance'],
    effectiveDate: '2026-03-01',
    blocks: [
      p('Effective Date: 1 March 2026'),
      p('Restricted: shared between HR and Finance only.'),
      h1('Purpose and Scope'),
      p(
        'This policy defines how compensation for members of the executive team is set and reviewed. It applies to the CEO and all direct reports of the CEO.',
      ),
      h1('Components of Compensation'),
      h2('Base Salary'),
      p(
        'Executive base salaries are benchmarked against the 60th percentile of comparable companies and reviewed once a year by the Compensation Committee.',
      ),
      h2('Annual Bonus'),
      p(
        'The target annual bonus is 30 percent of base salary for executives and 50 percent for the CEO. Payouts range from 0 to 200 percent of target depending on company and individual performance.',
      ),
      h2('Equity'),
      p(
        'Equity grants vest over 4 years with a 1 year cliff. Unvested equity is forfeited when an executive resigns.',
      ),
      h1('Approval and Governance'),
      p(
        'All changes to executive compensation require approval from the Compensation Committee. Finance validates budget impact before the committee meets. Executives may not approve their own compensation.',
      ),
      h1('Clawback'),
      p(
        'Bonus payments are subject to recovery for up to 3 years if the company restates its financial results because of misconduct.',
      ),
    ],
  },
  {
    file: 'finance/finance-expense-policy.txt',
    format: 'txt',
    title: 'Travel and Expense Policy',
    slug: 'expense-policy',
    category: 'finance',
    visibility: 'company',
    ownerTeam: 'finance',
    sharedWith: [],
    effectiveDate: '2026-01-15',
    blocks: [
      p('Effective Date: 15 January 2026'),
      h1('Purpose'),
      p(
        'This policy explains which business expenses Nexa reimburses and how to claim them. It applies to all employees who spend company money.',
      ),
      h1('Travel'),
      h2('Flights'),
      p(
        'Book economy class for flights shorter than 6 hours. Business class may be booked for flights longer than 6 hours with approval from your department head. Book at least 14 days in advance whenever possible.',
      ),
      h2('Accommodation'),
      p(
        'The hotel limit is 180 USD per night in major cities and 130 USD per night elsewhere. Book through the company travel portal.',
      ),
      h1('Meals and Entertainment'),
      p(
        'The meal allowance while travelling is 60 USD per day. Alcohol is not reimbursable. Client entertainment requires prior approval from a manager.',
      ),
      h1('Approval Limits'),
      li('Up to 500 USD: your direct manager.'),
      li('500 to 5,000 USD: your department head.'),
      li('Above 5,000 USD: the Finance Director.'),
      h1('Submitting Claims'),
      p(
        'Submit expense claims within 30 days of the expense, with itemised receipts for any amount above 25 USD. Approved claims are reimbursed within 10 working days.',
      ),
    ],
  },
  {
    file: 'finance/finance-budget-guidelines.pdf',
    format: 'pdf',
    title: 'Confidential Budget Guidelines',
    slug: 'budget-guidelines',
    category: 'finance',
    visibility: 'restricted',
    ownerTeam: 'finance',
    sharedWith: [],
    effectiveDate: '2026-01-01',
    blocks: [
      p('Effective Date: 1 January 2026'),
      p('Confidential: Finance use only.'),
      h1('Budget Cycle'),
      p(
        'The annual budget is prepared between September and November and approved by the board in December. Quarterly forecasts are updated in the first two weeks after each quarter ends.',
      ),
      h1('Planning Assumptions'),
      h2('Revenue'),
      p(
        'Revenue forecasts use a base growth rate of 12 percent for the next fiscal year, with a downside scenario of 4 percent.',
      ),
      h2('Headcount'),
      p(
        'Planned headcount growth is capped at 15 percent. Every new position needs a business case approved by Finance before recruiting starts.',
      ),
      h1('Spending Controls'),
      p(
        'Departments may not exceed their approved budget by more than 5 percent without written approval from the CFO. Unspent budget does not carry over to the next fiscal year.',
      ),
      h1('Capital Expenditure'),
      p(
        'Capital purchases above 50,000 USD require three supplier quotes and approval from the Investment Committee.',
      ),
    ],
  },
  {
    file: 'engineering/engineering-incident-runbook.md',
    format: 'md',
    title: 'Production Incident Runbook',
    slug: 'incident-runbook',
    category: 'runbook',
    visibility: 'restricted',
    ownerTeam: 'engineering',
    sharedWith: [],
    effectiveDate: '2026-02-15',
    blocks: [
      p('Effective Date: 15 February 2026'),
      h1('Severity Levels'),
      p(
        'Sev1 is a full outage or data loss affecting customers; the first response is due within 15 minutes. Sev2 is a major degradation with a workaround; the response is due within 1 hour. Sev3 is a minor issue handled during business hours.',
      ),
      h1('Responding to an Incident'),
      h2('Declare'),
      p(
        'Anyone can declare an incident by posting in the #incidents channel and paging the on-call engineer. The first responder becomes the incident commander until handing over explicitly.',
      ),
      h2('Mitigate'),
      p(
        'Prefer rollback over forward fixes. Roll back the most recent deployment first if the incident began within an hour of a release. Record every action in the incident channel.',
      ),
      h1('Escalation'),
      li(
        'If the on-call engineer does not acknowledge within 10 minutes, the page escalates to the secondary on-call.',
      ),
      li(
        'Sev1 incidents are escalated to the Head of Engineering after 30 minutes without mitigation.',
      ),
      h1('Communication'),
      p(
        'Post a status page update within 20 minutes of declaring a Sev1 and then every 30 minutes until resolution. Customer-facing wording is approved by the incident commander.',
      ),
      h1('Post-incident Review'),
      p(
        'A blameless post-incident review is held within 5 working days of every Sev1 and Sev2 incident. Action items are tracked in the engineering backlog with owners and due dates.',
      ),
    ],
  },
  {
    file: 'engineering/engineering-secure-coding-standard.docx',
    format: 'docx',
    title: 'Secure Coding Standard',
    slug: 'secure-coding-standard',
    category: 'policy',
    visibility: 'company',
    ownerTeam: 'engineering',
    sharedWith: [],
    effectiveDate: '2026-03-15',
    blocks: [
      p('Effective Date: 15 March 2026'),
      h1('Scope'),
      p(
        'This standard applies to all code written or deployed by Nexa, including scripts and infrastructure definitions.',
      ),
      h1('Secrets Management'),
      p(
        'Never commit credentials, tokens or private keys to source control. Store secrets in the approved secrets manager and rotate them at least every 90 days. A leaked secret must be rotated immediately.',
      ),
      h1('Input Validation'),
      p(
        'Validate all external input on the server, even if the client already validated it. Use parameterised queries for every database access; building SQL from strings is forbidden.',
      ),
      h1('Dependencies'),
      li('Pin dependency versions and commit the lock file.'),
      li('Run the dependency vulnerability scan in CI; critical findings block the release.'),
      li('Remove dependencies that are no longer used.'),
      h1('Code Review'),
      p(
        'Every change requires at least one approving review from someone other than the author. Changes touching authentication need a review from the Security Champion.',
      ),
    ],
  },
  {
    file: 'engineering/engineering-oncall-handbook.txt',
    format: 'txt',
    title: 'On-call Handbook',
    slug: 'oncall-handbook',
    category: 'handbook',
    visibility: 'restricted',
    ownerTeam: 'engineering',
    sharedWith: [],
    effectiveDate: '2026-02-01',
    blocks: [
      p('Effective Date: 1 February 2026'),
      h1('Rotation'),
      p(
        'On-call shifts last one week and start on Monday at 10:00. Every engineer in the platform group joins the rotation after completing the on-call training. Swaps must be agreed in the rotation channel before the shift starts.',
      ),
      h1('Expectations'),
      p(
        'The on-call engineer acknowledges pages within 10 minutes and has a laptop and reliable connectivity at all times. You do not need to fix every problem alone: escalate early.',
      ),
      h1('Compensation'),
      p(
        'On-call engineers receive a weekly stipend of 400 USD. Time spent working on an incident outside normal hours earns compensatory time off, 1 hour for every hour worked.',
      ),
      h1('Handover'),
      p(
        'At the end of each shift the outgoing engineer writes a handover note listing open incidents, noisy alerts and pending follow-ups, and walks the next engineer through it.',
      ),
    ],
  },
];
