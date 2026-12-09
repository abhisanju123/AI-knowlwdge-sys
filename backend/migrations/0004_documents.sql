-- Documents, their immutable versions, and the team-based access list.

CREATE TABLE documents (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stable machine identifier (used for idempotent ingestion), e.g. "employee-handbook".
  slug               text        NOT NULL,
  -- Display name used in citations.
  title              text        NOT NULL,
  category           text        NOT NULL DEFAULT 'other',
  -- 'company'    : readable by every authenticated team.
  -- 'restricted' : readable only by teams listed in document_teams (fail closed by default).
  visibility         text        NOT NULL DEFAULT 'restricted',
  status             text        NOT NULL DEFAULT 'pending',
  -- The version whose chunks are searchable. NULL until ingestion completes.
  current_version_id uuid,
  created_by         uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_slug_key UNIQUE (slug),
  CONSTRAINT documents_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT documents_category_check
    CHECK (category IN ('policy', 'handbook', 'runbook', 'finance', 'other')),
  CONSTRAINT documents_visibility_check CHECK (visibility IN ('company', 'restricted')),
  CONSTRAINT documents_status_check
    CHECK (status IN ('pending', 'processing', 'ready', 'failed'))
);

CREATE INDEX documents_visibility_idx ON documents (visibility);
CREATE INDEX documents_status_idx ON documents (status);

CREATE TRIGGER documents_set_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE document_versions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id     uuid        NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  version_number  integer     NOT NULL,
  source_filename text        NOT NULL,
  mime_type       text,
  file_size_bytes bigint,
  -- SHA-256 of the source file (lower-case hex). Identical content is never ingested twice.
  content_hash    text        NOT NULL,
  status          text        NOT NULL DEFAULT 'pending',
  error_message   text,
  created_by      uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_versions_number_key UNIQUE (document_id, version_number),
  CONSTRAINT document_versions_hash_key UNIQUE (document_id, content_hash),
  -- Target for composite foreign keys that must stay inside one document.
  CONSTRAINT document_versions_id_document_key UNIQUE (id, document_id),
  CONSTRAINT document_versions_number_check CHECK (version_number > 0),
  CONSTRAINT document_versions_size_check CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  CONSTRAINT document_versions_hash_format CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT document_versions_status_check
    CHECK (status IN ('pending', 'processing', 'ready', 'failed'))
);

CREATE INDEX document_versions_document_id_idx ON document_versions (document_id);

-- The current version must belong to the same document. When that version is deleted only
-- current_version_id is cleared (never the document id).
ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id, id)
  REFERENCES document_versions (id, document_id)
  ON DELETE SET NULL (current_version_id);

-- Which teams may read a 'restricted' document.
CREATE TABLE document_teams (
  document_id uuid        NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  team_id     uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  granted_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, team_id)
);

-- The hot path of every permission check: "which documents does this team see?"
CREATE INDEX document_teams_team_id_idx ON document_teams (team_id);
