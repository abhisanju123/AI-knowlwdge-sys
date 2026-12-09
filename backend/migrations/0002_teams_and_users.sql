-- Teams own documents access and API keys. Users belong to teams through user_teams.

CREATE TABLE teams (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text        NOT NULL,
  name        text        NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teams_slug_key UNIQUE (slug),
  CONSTRAINT teams_name_key UNIQUE (name),
  CONSTRAINT teams_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

CREATE TRIGGER teams_set_updated_at
  BEFORE UPDATE ON teams
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE users (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email        text        NOT NULL,
  display_name text        NOT NULL,
  -- 'admin' may manage API keys and documents; it does NOT grant read access to
  -- restricted documents (that comes only from team membership).
  role         text        NOT NULL DEFAULT 'member',
  is_active    boolean     NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_role_check CHECK (role IN ('admin', 'member'))
);

-- Case-insensitive uniqueness for e-mail addresses.
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE user_teams (
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  team_id    uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, team_id)
);

-- Reverse lookup: "who is in this team?"
CREATE INDEX user_teams_team_id_idx ON user_teams (team_id);
