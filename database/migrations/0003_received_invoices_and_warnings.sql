-- Advanced modules 7 and 9: invoices from suppliers, purchase orders, and warnings about fraud.

ALTER TABLE invoices ADD COLUMN order_reference text; -- the purchase order of the customer

CREATE TABLE suppliers (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid        NOT NULL REFERENCES companies (id),
  legal_name   text        NOT NULL,
  tax_number   text,
  bank_account text,                           -- the account that a person has confirmed
  email        text,
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id)
);
CREATE UNIQUE INDEX suppliers_tax_number_key ON suppliers (company_id, tax_number) WHERE archived_at IS NULL;

CREATE TABLE purchase_orders (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid        NOT NULL,
  supplier_id uuid        NOT NULL,
  number      text        NOT NULL,
  currency    char(3)     NOT NULL,
  order_date  date        NOT NULL,
  closed_at   timestamptz,
  created_by  uuid        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, number),
  FOREIGN KEY (company_id, supplier_id) REFERENCES suppliers (company_id, id),
  FOREIGN KEY (company_id, created_by)  REFERENCES memberships (company_id, user_id)
);
CREATE TABLE purchase_order_lines (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid           NOT NULL,
  order_id   uuid           NOT NULL,
  position   integer        NOT NULL CHECK (position > 0),
  name       text           NOT NULL,
  quantity   numeric(18, 6) NOT NULL CHECK (quantity > 0),
  unit_price numeric(18, 6) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (order_id, position),
  FOREIGN KEY (company_id, order_id) REFERENCES purchase_orders (company_id, id)
);

CREATE TABLE received_invoices (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id     uuid           NOT NULL,
  supplier_id    uuid           NOT NULL,
  order_id       uuid,
  source         text           NOT NULL CHECK (source IN ('upload', 'provider')),
  type           invoice_type   NOT NULL,
  number         text           NOT NULL,
  uuid           uuid           NOT NULL,
  issue_date     date           NOT NULL,
  due_date       date,
  currency       char(3)        NOT NULL,
  bank_account   text,
  taxable_total  numeric(18, 2) NOT NULL,
  tax_total      numeric(18, 2) NOT NULL,
  grand_total    numeric(18, 2) NOT NULL,
  xml            text           NOT NULL,      -- the file exactly as it came
  sha256         text           NOT NULL,
  differences    jsonb          NOT NULL DEFAULT '[]', -- against the order: [{ kind, item, ours, theirs, message }]
  status         text           NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'refused')),
  decision_note  text,
  decided_by     uuid,
  decided_at     timestamptz,
  received_at    timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, uuid),                   -- the same file never comes in twice
  FOREIGN KEY (company_id, supplier_id) REFERENCES suppliers (company_id, id),
  FOREIGN KEY (company_id, order_id)    REFERENCES purchase_orders (company_id, id),
  FOREIGN KEY (company_id, decided_by)  REFERENCES memberships (company_id, user_id),
  CONSTRAINT decision_has_a_person CHECK ((status = 'waiting') = (decided_by IS NULL))
);
CREATE INDEX received_invoices_list_idx     ON received_invoices (company_id, received_at DESC);
CREATE INDEX received_invoices_supplier_idx ON received_invoices (supplier_id, issue_date);
CREATE INDEX received_invoices_order_idx    ON received_invoices (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE received_invoice_lines (
  company_id  uuid           NOT NULL,
  received_id uuid           NOT NULL,
  position    integer        NOT NULL CHECK (position > 0),
  name        text           NOT NULL,
  quantity    numeric(18, 6) NOT NULL,
  unit_code   text           NOT NULL,
  unit_price  numeric(18, 6) NOT NULL,
  net_amount  numeric(18, 2) NOT NULL,
  tax_rate    numeric(5, 2),
  order_line  integer,                         -- the position on the order that this line belongs to
  PRIMARY KEY (received_id, position),
  FOREIGN KEY (company_id, received_id) REFERENCES received_invoices (company_id, id)
);

-- Something that could be fraud. The app never decides. A person does, and says why.
CREATE TABLE signals (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id  uuid        NOT NULL,
  received_id uuid        NOT NULL,
  kind        text        NOT NULL CHECK (kind IN ('duplicate', 'bank', 'tax', 'stamp')),
  code        text        NOT NULL,            -- which check found it
  message     text        NOT NULL,
  other_id    uuid,                            -- the earlier invoice that this one looks like
  status      text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fine', 'problem')),
  note        text,
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (received_id, code),
  FOREIGN KEY (company_id, received_id) REFERENCES received_invoices (company_id, id),
  FOREIGN KEY (company_id, other_id)    REFERENCES received_invoices (company_id, id),
  FOREIGN KEY (company_id, decided_by)  REFERENCES memberships (company_id, user_id),
  CONSTRAINT decision_has_a_reason CHECK (status = 'open' OR (decided_by IS NOT NULL AND note IS NOT NULL))
);
CREATE INDEX signals_open_idx ON signals (company_id, received_id) WHERE status = 'open';

-- The file and what it says never change. After a decision nothing does.
CREATE FUNCTION guard_received_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['order_id', 'differences', 'status', 'decision_note', 'decided_by', 'decided_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a received invoice cannot be deleted';
  END IF;
  IF OLD.status <> 'waiting' THEN
    RAISE EXCEPTION 'a decision about a received invoice is final';
  END IF;
  IF to_jsonb(NEW) - free <> to_jsonb(OLD) - free THEN
    RAISE EXCEPTION 'the content of a received invoice cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER received_invoices_guard BEFORE UPDATE OR DELETE ON received_invoices
  FOR EACH ROW EXECUTE FUNCTION guard_received_invoice();

-- The database also refuses an approval while a warning is open.
CREATE FUNCTION guard_received_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'approved' AND EXISTS (
       SELECT FROM signals WHERE received_id = NEW.id AND status <> 'fine') THEN
    RAISE EXCEPTION 'an invoice with an open warning cannot be approved';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER received_invoices_approval BEFORE UPDATE OF status ON received_invoices
  FOR EACH ROW EXECUTE FUNCTION guard_received_approval();
