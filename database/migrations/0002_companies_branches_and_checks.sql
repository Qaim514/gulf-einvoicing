-- Advanced modules 1 to 5: many companies and branches, comparing with the replies,
-- rule versions, the fix helper, and what a large number of invoices needs.

-- ---------------------------------------------------------------- a person in many companies

CREATE TABLE branches (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id          uuid        NOT NULL REFERENCES companies (id),
  name                text        NOT NULL,
  code                text        NOT NULL CHECK (code ~ '^[A-Z0-9]{2,6}$'), -- starts every invoice number
  is_main             boolean     NOT NULL DEFAULT false,
  registration_number text,                    -- a Saudi branch has its own CRN
  street              text,                    -- empty means: the address of the company
  building_number     text,
  district            text,
  city                text,
  region_code         text,
  postal_code         text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, name),
  UNIQUE (company_id, code)
);
CREATE UNIQUE INDEX branches_one_main_idx ON branches (company_id) WHERE is_main;
INSERT INTO branches (company_id, name, code, is_main) SELECT id, 'Main', 'MAIN', true FROM companies;

CREATE TABLE memberships (
  company_id  uuid        NOT NULL REFERENCES companies (id),
  user_id     uuid        NOT NULL REFERENCES users (id),
  role        user_role   NOT NULL,
  branch_id   uuid,                            -- empty means: every branch
  disabled_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branches (company_id, id),
  CONSTRAINT owner_sees_everything CHECK (role <> 'owner' OR branch_id IS NULL)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);
INSERT INTO memberships (company_id, user_id, role, disabled_at, created_at)
  SELECT company_id, id, role, disabled_at, created_at FROM users;

ALTER TABLE invoices
  DROP CONSTRAINT invoices_company_id_created_by_fkey,
  ADD FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id);
ALTER TABLE audit_log
  DROP CONSTRAINT audit_log_company_id_user_id_fkey,
  ADD FOREIGN KEY (company_id, user_id) REFERENCES memberships (company_id, user_id);
ALTER TABLE users ADD COLUMN last_company_id uuid;
UPDATE users SET last_company_id = company_id;
ALTER TABLE users
  DROP COLUMN company_id,
  DROP COLUMN role,
  DROP COLUMN disabled_at,
  ADD FOREIGN KEY (last_company_id, id) REFERENCES memberships (company_id, user_id);

-- ---------------------------------------------------------------- own numbers and units for each branch

ALTER TABLE number_series ADD COLUMN branch_id uuid;
UPDATE number_series s SET branch_id = b.id FROM branches b WHERE b.company_id = s.company_id;
ALTER TABLE number_series
  DROP CONSTRAINT number_series_pkey,
  ALTER COLUMN branch_id SET NOT NULL,
  ADD PRIMARY KEY (branch_id, invoice_type),
  ADD UNIQUE (company_id, prefix),             -- two branches can never give the same number
  ADD FOREIGN KEY (company_id, branch_id) REFERENCES branches (company_id, id);

ALTER TABLE units ADD COLUMN branch_id uuid;
UPDATE units u SET branch_id = b.id FROM branches b WHERE b.company_id = u.company_id;
ALTER TABLE units
  ALTER COLUMN branch_id SET NOT NULL,
  ADD FOREIGN KEY (company_id, branch_id) REFERENCES branches (company_id, id);
CREATE INDEX units_branch_idx ON units (branch_id, created_at DESC);

ALTER TABLE invoices ADD COLUMN branch_id uuid;
ALTER TABLE invoices DISABLE TRIGGER invoices_guard;
UPDATE invoices i SET branch_id = b.id FROM branches b WHERE b.company_id = i.company_id;
ALTER TABLE invoices ENABLE TRIGGER invoices_guard;
ALTER TABLE invoices
  ALTER COLUMN branch_id SET NOT NULL,
  ADD FOREIGN KEY (company_id, branch_id) REFERENCES branches (company_id, id);

-- The number comes from the branch, so an invoice with a number stays in its branch.
CREATE OR REPLACE FUNCTION guard_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['status', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'only a draft can be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (
       ('draft', 'issued'), ('issued', 'accepted'), ('issued', 'rejected'), ('rejected', 'issued')) THEN
    RAISE EXCEPTION 'an invoice cannot go from % to %', OLD.status, NEW.status;
  END IF;

  IF OLD.status <> 'draft' AND (NEW.number, NEW.issue_date, NEW.type, NEW.company_id, NEW.branch_id)
       IS DISTINCT FROM (OLD.number, OLD.issue_date, OLD.type, OLD.company_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'the number, issue date, type and branch are fixed after issue';
  END IF;

  IF OLD.status IN ('issued', 'accepted') AND to_jsonb(NEW) - free <> to_jsonb(OLD) - free THEN
    RAISE EXCEPTION 'an % invoice cannot be edited', OLD.status;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- many invoices

-- The dashboard counts by status, and the lists filter by date.
CREATE INDEX invoices_status_idx ON invoices (company_id, status);
CREATE INDEX invoices_issued_idx ON invoices (company_id, issue_date) WHERE issue_date IS NOT NULL;

-- ---------------------------------------------------------------- comparing with the other side

CREATE TABLE reconciliations (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid        NOT NULL,
  from_date  date        NOT NULL,
  to_date    date        NOT NULL,
  source     text        NOT NULL CHECK (source IN ('provider', 'replies', 'file')),
  ours       integer     NOT NULL,             -- files that we say were accepted or are on their way
  theirs     integer     NOT NULL,             -- entries on the other side
  matching   integer     NOT NULL,
  created_by uuid        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id),
  CHECK (from_date <= to_date)
);
CREATE INDEX reconciliations_list_idx ON reconciliations (company_id, created_at DESC);
CREATE TABLE reconciliation_differences (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id        uuid NOT NULL,
  reconciliation_id uuid NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('missing_there', 'missing_here', 'doubled', 'different')),
  number            text,
  uuid              text,
  invoice_id        uuid,
  field             text,
  ours              text,
  theirs            text,
  FOREIGN KEY (company_id, reconciliation_id) REFERENCES reconciliations (company_id, id),
  FOREIGN KEY (company_id, invoice_id)        REFERENCES invoices (company_id, id)
);
CREATE INDEX reconciliation_differences_idx ON reconciliation_differences (reconciliation_id);

-- ---------------------------------------------------------------- old invoices against another rule version

CREATE TABLE replays (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id       uuid        NOT NULL,
  from_date        date        NOT NULL,
  to_date          date        NOT NULL,
  rule_date        date        NOT NULL,       -- the rules that apply on this day
  rule_version     text        NOT NULL,
  status           text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done', 'failed')),
  total            integer     NOT NULL,
  checked          integer     NOT NULL DEFAULT 0,
  last_document_id uuid,                       -- where a stopped worker goes on
  claimed_until    timestamptz,
  error            text,
  created_by       uuid        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id),
  CHECK (from_date <= to_date)
);
CREATE INDEX replays_open_idx ON replays (created_at) WHERE status IN ('waiting', 'running');
CREATE TABLE replay_findings (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid       NOT NULL,
  replay_id  uuid       NOT NULL,
  invoice_id uuid       NOT NULL,
  change     text       NOT NULL CHECK (change IN ('new', 'gone')), -- only what the other version does differently
  rule_code  text       NOT NULL,
  level      rule_level NOT NULL,
  message    text       NOT NULL,
  FOREIGN KEY (company_id, replay_id)  REFERENCES replays (company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id)
);
CREATE INDEX replay_findings_idx ON replay_findings (replay_id, rule_code);

-- ---------------------------------------------------------------- the fix helper

-- A suggestion changes nothing until a person approves it.
CREATE TABLE fix_suggestions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid        NOT NULL,
  invoice_id  uuid        NOT NULL,
  rule_code   text        NOT NULL,
  source      text        NOT NULL CHECK (source IN ('library', 'ai')),
  explanation text        NOT NULL,
  target      text        NOT NULL CHECK (target IN ('invoice', 'customer', 'company')),
  changes     jsonb       NOT NULL DEFAULT '[]', -- [{ field, label, from, to }], empty when only a person can know the value
  status      text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'dismissed')),
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, decided_by) REFERENCES memberships (company_id, user_id),
  CONSTRAINT decision_has_a_person CHECK ((status = 'open') = (decided_by IS NULL))
);
CREATE INDEX fix_suggestions_invoice_idx ON fix_suggestions (invoice_id, created_at);
