-- Advanced module 10: links to Odoo and Shopify.

CREATE TABLE links (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id         uuid        NOT NULL,
  branch_id          uuid        NOT NULL,     -- its drafts go to this branch
  system             text        NOT NULL CHECK (system IN ('odoo', 'shopify')),
  address            text        NOT NULL,
  database_name      text        NOT NULL DEFAULT '', -- Odoo only: one server can hold several
  secret_ref         text        NOT NULL,     -- a name in the secret store, never the key itself
  payment_means_code text        NOT NULL,     -- neither system says it in a way that both countries accept
  import_from        date        NOT NULL,     -- older invoices were already sent some other way
  cursor             timestamptz,              -- everything changed before this moment is here
  running_since      timestamptz,
  last_run_at        timestamptz,
  last_problem       text,
  created_by         uuid        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  removed_at         timestamptz,
  UNIQUE (company_id, id),
  -- Connecting the same system again opens the old link, so nothing comes in twice.
  UNIQUE (company_id, system, address, database_name),
  FOREIGN KEY (company_id, branch_id)  REFERENCES branches (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES memberships (company_id, user_id)
);

-- One row for each invoice or order of the other system. It stays when the draft is deleted.
CREATE TABLE link_items (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id   uuid        NOT NULL,
  link_id      uuid        NOT NULL,
  external_id  text        NOT NULL,
  number       text        NOT NULL,           -- what the other system calls it
  state        text        NOT NULL CHECK (state IN ('imported', 'check', 'skipped')),
  message      text,                           -- what a person should look at
  changed_at   timestamptz NOT NULL,           -- its last change there, when we read it
  invoice_id   uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, external_id),
  FOREIGN KEY (company_id, link_id)    REFERENCES links (company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES invoices (company_id, id) ON DELETE SET NULL (invoice_id)
);
CREATE INDEX link_items_invoice_idx ON link_items (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX link_items_list_idx    ON link_items (link_id, updated_at DESC);
