-- Advanced module 8: shop computers that issue consumer invoices without internet.

-- A shop computer is its own unit, with its own certificate and its own chain, so it never has
-- to ask the server for the next counter.
ALTER TABLE units
  ADD COLUMN kind text NOT NULL DEFAULT 'server' CHECK (kind IN ('server', 'shop'));

CREATE TABLE shop_devices (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id      uuid        NOT NULL,
  branch_id       uuid        NOT NULL,
  unit_id         uuid UNIQUE,                 -- empty until the computer is connected
  name            text        NOT NULL,
  number_prefix   text        NOT NULL,        -- its invoice numbers are this and its own counter
  code_sha256     bytea       NOT NULL UNIQUE, -- the code that connects it, for a short time
  code_expires_at timestamptz NOT NULL,
  token_sha256    bytea UNIQUE,                -- what the computer proves itself with later
  public_key      text,                        -- the private key never leaves the computer
  certificate     text,
  problem         text,                        -- why its newest invoice was not taken in
  last_seen_at    timestamptz,
  stopped_at      timestamptz,                 -- sales from before this moment still come in
  created_by      uuid        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, name),
  UNIQUE (company_id, number_prefix),
  FOREIGN KEY (company_id, branch_id)  REFERENCES branches (company_id, id),
  FOREIGN KEY (company_id, unit_id)    REFERENCES units (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id),
  CONSTRAINT connected_is_complete CHECK (
    num_nulls(unit_id, token_sha256, public_key, certificate) IN (0, 4))
);
