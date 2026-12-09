-- Document management: ownership, effective dates, change notes and duplicate lookups.

-- The team that owns a document. Only admins of the OWNER team may upload new versions,
-- edit or delete it. It is always taken from the authenticated principal on upload (never
-- from client input). NULL = unowned: no admin can manage it (fail closed).
ALTER TABLE documents
  ADD COLUMN owner_team_id uuid REFERENCES teams (id) ON DELETE RESTRICT;

CREATE INDEX documents_owner_team_id_idx ON documents (owner_team_id);

-- Per-version metadata: the date the content takes effect, why it changed, and basic
-- structure statistics recorded at ingestion time.
ALTER TABLE document_versions
  ADD COLUMN effective_date date,
  ADD COLUMN change_note    text,
  ADD COLUMN page_count     integer,
  ADD COLUMN section_count  integer,
  ADD COLUMN chunk_count    integer,
  ADD CONSTRAINT document_versions_change_note_check
    CHECK (change_note IS NULL OR length(change_note) <= 1000),
  ADD CONSTRAINT document_versions_counts_check
    CHECK (
      (page_count    IS NULL OR page_count    >= 0) AND
      (section_count IS NULL OR section_count >= 0) AND
      (chunk_count   IS NULL OR chunk_count   >= 0)
    );

-- Duplicate detection looks a file hash up across documents.
CREATE INDEX document_versions_content_hash_idx ON document_versions (content_hash);
