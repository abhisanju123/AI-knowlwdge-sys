-- Chat history for the web UI. A conversation belongs to ONE user acting through ONE team (the
-- team of the API key that created it), so a user who belongs to several teams never sees
-- answers that were produced from another team's documents.
--
-- Answers are stored with their citations (document and section ids) so they can be shown again
-- without calling the language model. Whether a stored answer may still be displayed is decided
-- when it is read: if the team lost access to any cited document, the text is withheld.

CREATE TABLE conversations (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id    uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  title      text        NOT NULL DEFAULT 'New conversation',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversations_title_check CHECK (length(title) BETWEEN 1 AND 200)
);

CREATE INDEX conversations_owner_idx ON conversations (user_id, team_id, updated_at DESC);

CREATE TABLE conversation_messages (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Display order. created_at is not enough: rows of one transaction share the same now().
  seq             bigint      GENERATED ALWAYS AS IDENTITY,
  conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  role            text        NOT NULL,
  content         text        NOT NULL,
  -- Assistant messages only: false for "I don't know".
  answered        boolean,
  citations       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversation_messages_role_check CHECK (role IN ('user', 'assistant')),
  CONSTRAINT conversation_messages_answered_check
    CHECK ((role = 'assistant') = (answered IS NOT NULL))
);

CREATE INDEX conversation_messages_conversation_idx
  ON conversation_messages (conversation_id, seq);

CREATE TRIGGER conversations_set_updated_at
  BEFORE UPDATE ON conversations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
