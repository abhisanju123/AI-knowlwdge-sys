/**
 * The single definition of "may this team read this document?" as a SQL predicate.
 *
 * A document is readable when it is company-wide, or when the caller's team is listed in
 * document_teams. A restricted document with no team rows is readable by nobody (fail closed).
 *
 * Every query that returns document content or chunks (including vector retrieval in the
 * RAG module later) must embed this predicate so the database enforces the rule, rather
 * than filtering results in application code or trusting the LLM.
 *
 * @param teamParam positional parameter holding the caller's team id, e.g. "$1"
 * @param alias     alias of the documents table in the surrounding query
 *
 * Both arguments are internal constants, never user input.
 */
export function accessibleDocumentPredicate(teamParam: string, alias = 'd'): string {
  return `(${alias}.visibility = 'company' OR EXISTS (
    SELECT 1 FROM document_teams dt
     WHERE dt.document_id = ${alias}.id AND dt.team_id = ${teamParam}
  ))`;
}
