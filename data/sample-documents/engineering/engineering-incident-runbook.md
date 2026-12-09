# Production Incident Runbook

Effective Date: 15 February 2026

## Severity Levels

Sev1 is a full outage or data loss affecting customers; the first response is due within 15 minutes. Sev2 is a major degradation with a workaround; the response is due within 1 hour. Sev3 is a minor issue handled during business hours.

## Responding to an Incident

### Declare

Anyone can declare an incident by posting in the #incidents channel and paging the on-call engineer. The first responder becomes the incident commander until handing over explicitly.

### Mitigate

Prefer rollback over forward fixes. Roll back the most recent deployment first if the incident began within an hour of a release. Record every action in the incident channel.

## Escalation

- If the on-call engineer does not acknowledge within 10 minutes, the page escalates to the secondary on-call.
- Sev1 incidents are escalated to the Head of Engineering after 30 minutes without mitigation.
## Communication

Post a status page update within 20 minutes of declaring a Sev1 and then every 30 minutes until resolution. Customer-facing wording is approved by the incident commander.

## Post-incident Review

A blameless post-incident review is held within 5 working days of every Sev1 and Sev2 incident. Action items are tracked in the engineering backlog with owners and due dates.
