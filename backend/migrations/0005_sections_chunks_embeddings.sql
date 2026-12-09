-- Structure of a document version (sections), the text pieces used for retrieval (chunks),
-- and the vector embeddings of those chunks.

CREATE TABLE document_sections (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id   uuid        NOT NULL REFERENCES document_versions (id) ON DELETE CASCADE,
  parent_id    uuid        REFERENCES document_sections (id) ON DELETE CASCADE,
  ordinal      integer     NOT NULL,
  level        integer     NOT NULL DEFAULT 1,
  heading      text        NOT NULL,
  -- Full heading trail used in citations, e.g. "4. Expenses > 4.2 Travel".
  section_path text        NOT NULL,
  page_start   integer,
  page_end     integer,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_sections_ordinal_key UNIQUE (version_id, ordinal),
  CONSTRAINT document_sections_id_version_key UNIQUE (id, version_id),
  CONSTRAINT document_sections_level_check CHECK (level >= 1),
  CONSTRAINT document_sections_pages_check
    CHECK (page_start IS NULL OR page_end IS NULL OR page_end >= page_start)
);

CREATE INDEX document_sections_parent_id_idx ON document_sections (parent_id);

CREATE TABLE document_chunks (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- document_id is stored next to version_id so permission checks avoid an extra join;
  -- the composite foreign key below guarantees the two never disagree.
  document_id uuid        NOT NULL,
  version_id  uuid        NOT NULL,
  section_id  uuid,
  ordinal     integer     NOT NULL,
  content     text        NOT NULL,
  token_count integer,
  page_start  integer,
  -- Full-text index source for hybrid (keyword + vector) retrieval.
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_chunks_ordinal_key UNIQUE (version_id, ordinal),
  CONSTRAINT document_chunks_content_check CHECK (length(content) > 0),
  CONSTRAINT document_chunks_token_count_check CHECK (token_count IS NULL OR token_count >= 0),
  CONSTRAINT document_chunks_version_document_fk
    FOREIGN KEY (version_id, document_id)
    REFERENCES document_versions (id, document_id) ON DELETE CASCADE,
  CONSTRAINT document_chunks_section_version_fk
    FOREIGN KEY (section_id, version_id)
    REFERENCES document_sections (id, version_id) ON DELETE SET NULL (section_id)
);

CREATE INDEX document_chunks_document_id_idx ON document_chunks (document_id);
CREATE INDEX document_chunks_section_id_idx ON document_chunks (section_id);
CREATE INDEX document_chunks_tsv_idx ON document_chunks USING gin (tsv);

-- Embeddings live in their own table so the embedding model can change (re-embedding)
-- without touching chunk text. 768 dimensions matches nomic-embed-text.
CREATE TABLE chunk_embeddings (
  chunk_id   uuid         NOT NULL REFERENCES document_chunks (id) ON DELETE CASCADE,
  model      text         NOT NULL,
  embedding  vector(768)  NOT NULL,
  created_at timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (chunk_id, model)
);

-- Approximate nearest-neighbour search using cosine distance.
CREATE INDEX chunk_embeddings_embedding_hnsw_idx
  ON chunk_embeddings USING hnsw (embedding vector_cosine_ops);
