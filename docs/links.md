# Links to Odoo and Shopify

An owner connects a system under **Connect → Other systems**. "Import now" brings in what is new. An
API key can start it too, so a timer can call `POST /links/:id/run`.

**This was tested against a pretend Odoo and Shopify, not against real ones.** The pretend systems
(`apps/fake-provider/src/odoo.ts` and `shopify.ts`) follow the official guides. The Shopify part runs each
question against a schema with the fields from Shopify's reference, so a wrong field name fails. The names
of Odoo's invoice fields could not be checked on a page, because Odoo's guide does not list them. Try it
on a test database before you trust it.

## What happens in an import

1. The app asks for posted customer invoices (Odoo) or orders (Shopify) that changed since the last time.
2. Each one becomes a **draft**. Nothing is sent. A person looks at it and presses Send.
3. The app works out every amount again and compares the total with the other system.

| It says    | What it means                                                                               |
| ---------- | ------------------------------------------------------------------------------------------- |
| Imported   | The total is the same, or differs by at most one cent for each line because of rounding.    |
| Look at it | A draft exists, but the total differs, the unit is unknown, or it is in another currency.   |
| Left out   | No draft. The list says why. When someone corrects it over there, the next import takes it. |

## Why nothing comes in twice

- Each invoice of the other system has one row in `link_items`, and the database refuses a second one.
  The row and the draft are saved in the same transaction.
- The row stays when you delete the draft, and when you remove the link and connect it again.
- The app remembers the last change it read. It goes back 10 minutes each time, because a change can
  appear a little later than its own time.
- You choose the first day. Invoices from before that day were already sent some other way.

An import makes at most about 200 drafts and then says that there are more. If it stops in the middle,
press the button again.

## What it needs

**Odoo 19 or newer.** The app uses the JSON-2 API. The older ways (`/xmlrpc` and `/jsonrpc`) are planned
to disappear in Odoo 20. Make an API key for a user who may read invoices.

**Shopify.** Make an app in your own organization with the `read_orders` permission, and use its client ID
and secret. Shopify gives only the last 60 days of orders without the `read_all_orders` permission. Names
and addresses need Shopify's approval for protected customer data.

The key is saved next to the signing keys and never in the database. Removing the link deletes it. The app
only talks to addresses on the public internet, and it sends a Shopify secret only to `*.myshopify.com`.

## What it does not do

- It does not send anything back to Odoo or Shopify.
- A change after the import does not come over. For a refund, make a credit note here.
- Odoo credit notes and invoices with a line below zero stay out.
- A Shopify order with more than 100 lines stays out. Use the CSV import for it.
- UAE companies get only orders with a company name, because UAE e-invoicing does not cover consumers.
- For other accounting programs, use the CSV import under **Invoices → Import**.

## Try it on your computer

Start the app as the README says, then connect one of these. Set the first day to a week ago.

| System  | Address                         | Other fields                                                          |
| ------- | ------------------------------- | --------------------------------------------------------------------- |
| Odoo    | `http://localhost:4000/odoo`    | Database `demo-sa` or `demo-ae`, API key `demo-odoo-key`              |
| Shopify | `http://localhost:4000/shopify` | Client ID `demo-sa` or `demo-ae`, client secret `demo-shopify-secret` |

Such addresses work only while `ALLOW_LOCAL_LINKS=true` is in your `.env` file. The containers in `deploy/` turn
it off. On a public server with HTTPS, use `https://<your address>/fake/odoo` instead.
