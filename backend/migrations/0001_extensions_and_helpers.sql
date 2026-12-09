-- pgvector powers similarity search over document chunk embeddings.
CREATE EXTENSION IF NOT EXISTS vector;

-- Keeps updated_at current on every UPDATE (attached per table below).
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
