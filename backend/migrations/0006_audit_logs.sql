-- Security audit trail. Rows reference actors with ON DELETE SET NULL so the history
-- survives deletion of keys, users or teams. Never store API keys or key hashes here.

CREATE TABLE audit_logs (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  request_id    text,
  -- Dotted event name, e.g. 'auth.failed', 'document.access_denied', 'api_key.revoked'.
  action        text        NOT NULL,
  outcome       text        NOT NULL,
  api_key_id    uuid        REFERENCES api_keys (id) ON DELETE SET NULL,
  user_id       uuid        REFERENCES users (id) ON DELETE SET NULL,
  team_id       uuid        REFERENCES teams (id) ON DELETE SET NULL,
  resource_type text,
  resource_id   text,
  ip_address    inet,
  user_agent    text,
  metadata      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT audit_logs_outcome_check CHECK (outcome IN ('success', 'denied', 'failure'))
);

CREATE INDEX audit_logs_occurred_at_idx ON audit_logs (occurred_at DESC);
CREATE INDEX audit_logs_team_time_idx ON audit_logs (team_id, occurred_at DESC);
CREATE INDEX audit_logs_action_time_idx ON audit_logs (action, occurred_at DESC);
CREATE INDEX audit_logs_api_key_id_idx ON audit_logs (api_key_id);
CREATE INDEX audit_logs_user_id_idx ON audit_logs (user_id);
