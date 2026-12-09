-- API keys authenticate callers. Only a keyed hash of the key is stored, never the key itself.
-- Every key is bound to exactly one team, and that team identity is what the server uses
-- for authorization (the client can never choose or override it).

CREATE TABLE api_keys (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id      uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         text        NOT NULL,
  -- Non-secret leading characters (e.g. "ska_AbCd1234") so humans can identify a key.
  key_prefix   text        NOT NULL,
  -- Lower-case hex HMAC-SHA256 of the full key (peppered with a server-side secret).
  key_hash     text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash),
  CONSTRAINT api_keys_key_hash_format CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT api_keys_key_prefix_format CHECK (key_prefix ~ '^ska_[A-Za-z0-9_-]{8}$'),
  CONSTRAINT api_keys_expiry_after_creation CHECK (expires_at IS NULL OR expires_at > created_at),
  -- The key's user must really be a member of the key's team. Removing the membership
  -- removes the key, so a key can never outlive the access it was issued for.
  CONSTRAINT api_keys_user_team_member_fk
    FOREIGN KEY (user_id, team_id) REFERENCES user_teams (user_id, team_id) ON DELETE CASCADE
);

CREATE INDEX api_keys_team_id_idx ON api_keys (team_id);
CREATE INDEX api_keys_user_id_idx ON api_keys (user_id);
