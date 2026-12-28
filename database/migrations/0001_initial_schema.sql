-- Gulf e-invoicing MVP: first database migration.
-- Tested on PostgreSQL 18. The migration tool runs this file in one transaction.
--
-- The database guards what must never break: links, unique numbers, the Saudi
-- chain and locked records. Official rules that can change (tax rates, tax
-- number formats, emirate codes) belong in the code, not here.

-- ---------------------------------------------------------------- types

CREATE TYPE user_role       AS ENUM ('owner', 'accountant', 'viewer');
CREATE TYPE party_type      AS ENUM ('business', 'consumer');
CREATE TYPE product_kind    AS ENUM ('goods', 'service');
CREATE TYPE tax_category    AS ENUM ('S', 'Z', 'E', 'O');  -- standard, zero-rated, exempt, out of scope
CREATE TYPE invoice_type    AS ENUM ('invoice', 'credit_note');
CREATE TYPE invoice_status  AS ENUM ('draft', 'issued', 'accepted', 'rejected');
CREATE TYPE document_format AS ENUM ('SA_UBL', 'AE_PINT');
CREATE TYPE send_channel    AS ENUM ('sa_clearance', 'sa_reporting', 'ae_provider');
CREATE TYPE send_result     AS ENUM ('queued', 'sending', 'accepted', 'accepted_with_warnings', 'rejected', 'no_reply');
CREATE TYPE rule_level      AS ENUM ('error', 'warning');

-- ---------------------------------------------------------------- business setup

CREATE TABLE companies (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  country             char(2)     NOT NULL CHECK (country IN ('SA', 'AE')),
  legal_name          text        NOT NULL,
  legal_name_ar       text,
  tax_number          text        NOT NULL,
  registration_scheme    text,                 -- CRN in Saudi Arabia, TL (trade licence) in the UAE
  registration_number    text,
  registration_authority text,                 -- who issued a UAE trade licence
  bank_account        text,                    -- IBAN, needed for bank transfers in the UAE
  street              text        NOT NULL,
  building_number     text,
  district            text,
  city                text        NOT NULL,
  region_code         text,                    -- emirate code in the UAE
  postal_code         text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country, tax_number)
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id    uuid        NOT NULL REFERENCES companies (id),
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  full_name     text        NOT NULL,
  role          user_role   NOT NULL,
  failed_logins integer     NOT NULL DEFAULT 0, -- five wrong passwords lock the account for 15 minutes
  locked_until  timestamptz,
  disabled_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE customers (
  id                        uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id                uuid        NOT NULL REFERENCES companies (id),
  type                      party_type  NOT NULL,
  legal_name                text        NOT NULL,
  tax_number                text,              -- empty shows a warning for a business
  registration_scheme       text,
  registration_number       text,
  registration_authority    text,
  electronic_address_scheme text,              -- 0235 in the UAE
  electronic_address        text,
  email                     text,
  street                    text,
  building_number           text,
  district                  text,
  city                      text,
  region_code               text,
  postal_code               text,
  country                   char(2)     NOT NULL,
  archived_at               timestamptz,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);

CREATE TABLE products (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid           NOT NULL REFERENCES companies (id),
  kind         product_kind   NOT NULL,
  name         text           NOT NULL,
  description  text,
  unit_code    text           NOT NULL,        -- official unit code, for example HUR for hour
  unit_price   numeric(18, 6) NOT NULL CHECK (unit_price >= 0),
  tax_category tax_category   NOT NULL,
  tax_reason_code     text,                    -- official code when no tax is charged
  classification_code text,                    -- HS code, needed for goods in the UAE
  archived_at  timestamptz,
  created_at   timestamptz    NOT NULL DEFAULT now(),
  updated_at   timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);

-- The next invoice number. A row lock leaves no gaps. A PostgreSQL sequence can.
CREATE TABLE number_series (
  company_id   uuid         NOT NULL REFERENCES companies (id),
  invoice_type invoice_type NOT NULL,
  prefix       text         NOT NULL,          -- for example INV-
  next_number  bigint       NOT NULL DEFAULT 1 CHECK (next_number > 0),
  PRIMARY KEY (company_id, invoice_type)
);

-- One Saudi unit is one certificate and one chain of documents.
CREATE TABLE units (
  id                     uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id             uuid        NOT NULL REFERENCES companies (id),
  name                   text        NOT NULL,
  last_counter           bigint      NOT NULL DEFAULT 0 CHECK (last_counter >= 0),
  last_hash              text        NOT NULL  -- starts as the hash of "0"
    DEFAULT 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==',
  mode                   text        NOT NULL DEFAULT 'test' CHECK (mode IN ('test', 'sandbox')),
  certificate_ref        text,                 -- a name in the secret store, never the key itself
  certificate_expires_at timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, name)
);

-- ---------------------------------------------------------------- invoices

CREATE TABLE invoices (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id          uuid           NOT NULL REFERENCES companies (id),
  type                invoice_type   NOT NULL DEFAULT 'invoice',
  status              invoice_status NOT NULL DEFAULT 'draft',
  number              text,                    -- given when the invoice is issued
  customer_id         uuid,
  buyer_type          party_type     NOT NULL, -- decides clearance or reporting in Saudi Arabia
  original_invoice_id uuid,                    -- credit notes only
  credit_reason_code  text,
  credit_reason       text,
  currency            char(3)        NOT NULL,
  exchange_rate       numeric(18, 6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  issue_date          date,
  supply_date         date,
  due_date            date,
  payment_means_code  text,
  transaction_type    text,                    -- UAE only: 8 digits of 0 or 1
  note                text,
  line_total          numeric(18, 2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  discount_total      numeric(18, 2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  taxable_total       numeric(18, 2) NOT NULL DEFAULT 0 CHECK (taxable_total >= 0),
  tax_total           numeric(18, 2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  grand_total         numeric(18, 2) NOT NULL DEFAULT 0,
  tax_total_local     numeric(18, 2) NOT NULL DEFAULT 0, -- in SAR or AED
  grand_total_local   numeric(18, 2) NOT NULL DEFAULT 0, -- in SAR or AED
  seller_snapshot     jsonb,                   -- seller and buyer details as they were at issue
  buyer_snapshot      jsonb,
  issued_at           timestamptz,
  send_deadline_at    timestamptz,             -- 24 hours for a Saudi consumer invoice
  created_by          uuid           NOT NULL,
  created_at          timestamptz    NOT NULL DEFAULT now(),
  updated_at          timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, number),
  FOREIGN KEY (company_id, customer_id)         REFERENCES customers (company_id, id),
  FOREIGN KEY (company_id, original_invoice_id) REFERENCES invoices (company_id, id),
  FOREIGN KEY (company_id, created_by)          REFERENCES users (company_id, id),
  CONSTRAINT totals_add_up CHECK (
    taxable_total = line_total - discount_total AND grand_total = taxable_total + tax_total),
  CONSTRAINT credit_note_has_original CHECK (
    (type = 'credit_note') = (original_invoice_id IS NOT NULL)),
  CONSTRAINT issued_is_complete CHECK (
    status = 'draft' OR (number IS NOT NULL AND issue_date IS NOT NULL AND issued_at IS NOT NULL
                         AND seller_snapshot IS NOT NULL)),
  CONSTRAINT business_has_customer CHECK (
    status = 'draft' OR buyer_type = 'consumer' OR customer_id IS NOT NULL)
);
CREATE INDEX invoices_list_idx     ON invoices (company_id, created_at DESC);
CREATE INDEX invoices_customer_idx ON invoices (company_id, customer_id);
CREATE INDEX invoices_original_idx ON invoices (original_invoice_id) WHERE original_invoice_id IS NOT NULL;
CREATE INDEX invoices_deadline_idx ON invoices (send_deadline_at) WHERE status IN ('issued', 'rejected');

CREATE TABLE invoice_lines (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id         uuid           NOT NULL,
  invoice_id         uuid           NOT NULL,
  position           integer        NOT NULL CHECK (position > 0),
  product_id         uuid,
  kind               product_kind   NOT NULL,
  name               text           NOT NULL,  -- copied, so a later product change does not alter it
  description        text,
  unit_code          text           NOT NULL,
  classification_code text,
  quantity           numeric(18, 6) NOT NULL CHECK (quantity > 0),
  unit_price         numeric(18, 6) NOT NULL CHECK (unit_price >= 0),
  discount_amount    numeric(18, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  net_amount         numeric(18, 2) NOT NULL CHECK (net_amount >= 0),
  tax_category       tax_category   NOT NULL,
  tax_rate           numeric(5, 2)  NOT NULL CHECK (tax_rate >= 0),
  tax_reason_code    text,                     -- why a line is zero-rated, exempt or out of scope
  tax_amount         numeric(18, 2) NOT NULL CHECK (tax_amount >= 0),
  tax_amount_local   numeric(18, 2) NOT NULL,  -- the UAE file needs both line amounts in AED
  total_amount_local numeric(18, 2) NOT NULL,
  UNIQUE (invoice_id, position),
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, product_id) REFERENCES products (company_id, id)
);

-- ---------------------------------------------------------------- documents and sending

-- One invoice can have several documents. Each rejected try stays here for good.
CREATE TABLE documents (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id    uuid            NOT NULL,
  invoice_id    uuid            NOT NULL,
  format        document_format NOT NULL,
  uuid          uuid            NOT NULL UNIQUE DEFAULT gen_random_uuid(), -- the ID inside the XML
  unit_id       uuid,                          -- unit, counter and hashes: Saudi chain only
  counter       bigint CHECK (counter > 0),
  previous_hash text,
  hash          text,
  xml           bytea           NOT NULL,      -- the exact file that is sent
  xml_sha256    bytea           NOT NULL GENERATED ALWAYS AS (sha256(xml)) STORED,
  created_at    timestamptz     NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (unit_id, counter),
  UNIQUE (unit_id, previous_hash),             -- two documents can never follow the same one
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id),
  FOREIGN KEY (company_id, unit_id)    REFERENCES units (company_id, id),
  CONSTRAINT saudi_chain_is_complete CHECK (
    CASE format
      WHEN 'SA_UBL' THEN num_nulls(unit_id, counter, previous_hash, hash) = 0
      ELSE num_nonnulls(unit_id, counter, previous_hash, hash) = 0
    END)
);
CREATE INDEX documents_invoice_idx ON documents (invoice_id, created_at);

-- Every try to send a document. A queued row is saved together with the document,
-- so a crash before the job reaches Redis loses nothing.
CREATE TABLE submissions (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid         NOT NULL,
  document_id uuid         NOT NULL,
  unit_id     uuid,                            -- copied from the document, to find the next one in a chain fast
  counter     bigint,
  try_number  integer      NOT NULL CHECK (try_number > 0),
  channel     send_channel NOT NULL,
  result      send_result  NOT NULL DEFAULT 'queued',
  send_after  timestamptz  NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  finished_at timestamptz,
  http_status integer,
  reply_body  text,                            -- the exact reply, including a cleared Saudi invoice
  created_at  timestamptz  NOT NULL DEFAULT now(),
  UNIQUE (document_id, try_number),
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id),
  CONSTRAINT finished_has_time CHECK (
    (result IN ('queued', 'sending')) = (finished_at IS NULL))
);
CREATE UNIQUE INDEX submissions_one_open_idx     ON submissions (document_id) WHERE result IN ('queued', 'sending');
CREATE UNIQUE INDEX submissions_one_accepted_idx ON submissions (document_id) WHERE result IN ('accepted', 'accepted_with_warnings');
CREATE INDEX submissions_due_idx                 ON submissions (send_after)  WHERE result = 'queued';
CREATE INDEX submissions_sending_idx             ON submissions (sent_at)     WHERE result = 'sending';
CREATE INDEX submissions_chain_idx               ON submissions (unit_id, counter) WHERE result IN ('queued', 'sending');

-- document_id is empty when a draft is checked before a document exists.
CREATE TABLE rule_results (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid        NOT NULL,
  invoice_id   uuid        NOT NULL,
  document_id  uuid,
  source       text        NOT NULL CHECK (source IN ('app', 'zatca_tool', 'pint_ae', 'authority')),
  rule_version text        NOT NULL,
  rule_code    text        NOT NULL,
  level        rule_level  NOT NULL,
  field        text,
  message      text        NOT NULL,
  checked_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, invoice_id)  REFERENCES invoices (company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id)
);
CREATE INDEX rule_results_invoice_idx ON rule_results (invoice_id, checked_at DESC);

-- ---------------------------------------------------------------- safety records

-- The same request key returns the first answer and makes nothing new.
CREATE TABLE request_keys (
  company_id      uuid        NOT NULL REFERENCES companies (id),
  request_key     text        NOT NULL,
  action          text        NOT NULL,        -- for example invoices.issue
  request_sha256  bytea       NOT NULL,        -- the same key with different content is an error
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, action, request_key)
);

-- Each problem gets one row, and each row sends one email.
CREATE TABLE alerts (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid        NOT NULL,
  invoice_id  uuid        NOT NULL,
  kind        text        NOT NULL CHECK (kind IN ('rejected', 'deadline')),
  problem_key text        NOT NULL UNIQUE,     -- the same problem cannot be added twice
  message     text        NOT NULL,
  emailed_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id)
);
CREATE INDEX alerts_waiting_idx ON alerts (created_at) WHERE emailed_at IS NULL;

CREATE TABLE audit_log (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid        NOT NULL REFERENCES companies (id),
  user_id     uuid,                            -- empty when the system made the change
  action      text        NOT NULL,
  entity_type text        NOT NULL,
  entity_id   uuid        NOT NULL,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);
CREATE INDEX audit_log_entity_idx ON audit_log (company_id, entity_type, entity_id, created_at);

-- ---------------------------------------------------------------- locks on finished records

CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be changed or deleted', TG_TABLE_NAME;
END $$;

CREATE TRIGGER documents_locked BEFORE UPDATE OR DELETE ON documents
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audit_log_locked BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- A finished try never changes, so a second answer from the provider has no effect.
CREATE FUNCTION guard_submission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.finished_at IS NOT NULL THEN
    RAISE EXCEPTION 'a finished try cannot be changed, and no try can be deleted';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER submissions_guard BEFORE UPDATE OR DELETE ON submissions
  FOR EACH ROW EXECUTE FUNCTION guard_submission();

-- draft -> issued -> accepted or rejected, and rejected -> issued after a fix.
CREATE FUNCTION guard_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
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

  IF OLD.status <> 'draft' AND (NEW.number, NEW.issue_date, NEW.type, NEW.company_id)
       IS DISTINCT FROM (OLD.number, OLD.issue_date, OLD.type, OLD.company_id) THEN
    RAISE EXCEPTION 'the number, issue date and type are fixed after issue';
  END IF;

  IF OLD.status IN ('issued', 'accepted') AND to_jsonb(NEW) - free <> to_jsonb(OLD) - free THEN
    RAISE EXCEPTION 'an % invoice cannot be edited', OLD.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoices_guard BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION guard_invoice();

-- The row lock makes a line edit wait if the invoice is being issued or edited.
CREATE FUNCTION guard_invoice_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid;
  state  invoice_status;
BEGIN
  FOREACH target IN ARRAY CASE TG_OP
      WHEN 'INSERT' THEN ARRAY[NEW.invoice_id]
      WHEN 'DELETE' THEN ARRAY[OLD.invoice_id]
      ELSE ARRAY[OLD.invoice_id, NEW.invoice_id] END
  LOOP
    SELECT status INTO state FROM invoices WHERE id = target FOR NO KEY UPDATE;
    IF state IN ('issued', 'accepted') THEN
      RAISE EXCEPTION 'the lines of an % invoice cannot be edited', state;
    END IF;
  END LOOP;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER invoice_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION guard_invoice_line();

