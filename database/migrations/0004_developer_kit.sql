-- Advanced module 6: test companies, API keys and signed webhooks.

-- A test company is a copy for trying things. It has its own invented tax number and its own data.
ALTER TABLE companies ADD COLUMN test_of uuid UNIQUE REFERENCES companies (id);

CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid        NOT NULL,
  name         text        NOT NULL,
  start        text        NOT NULL,           -- the first letters, so a person can tell keys apart
  key_sha256   bytea       NOT NULL UNIQUE,    -- the key itself is shown once and never saved
  role         user_role   NOT NULL CHECK (role <> 'owner'),
  branch_id    uuid,                           -- empty means: every branch
  created_by   uuid        NOT NULL,           -- the key stops when this person loses access
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, branch_id)  REFERENCES branches (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id)
);
ALTER TABLE audit_log
  ADD COLUMN api_key_id uuid,                  -- set when a program made the change
  ADD FOREIGN KEY (company_id, api_key_id) REFERENCES api_keys (company_id, id);

CREATE TABLE webhooks (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid        NOT NULL,
  url        text        NOT NULL,
  events     text[]      NOT NULL CHECK (cardinality(events) > 0),
  secret_ref text        NOT NULL,             -- the name of the file with the signing secret
  created_by uuid        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id)
);
CREATE INDEX webhooks_company_idx ON webhooks (company_id) WHERE removed_at IS NULL;

-- Written in the same transaction as the change, so no message is lost and none is about something undone.
CREATE TABLE webhook_messages (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid        NOT NULL,
  webhook_id   uuid        NOT NULL,
  event        text        NOT NULL,
  body         text        NOT NULL,           -- exactly the bytes that are signed and sent
  tries        integer     NOT NULL DEFAULT 0,
  next_try_at  timestamptz DEFAULT now(),      -- empty when it arrived or when the app gave up
  delivered_at timestamptz,
  last_status  integer,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, webhook_id) REFERENCES webhooks (company_id, id)
);
CREATE INDEX webhook_messages_due_idx  ON webhook_messages (next_try_at) WHERE next_try_at IS NOT NULL;
CREATE INDEX webhook_messages_list_idx ON webhook_messages (webhook_id, created_at DESC);
