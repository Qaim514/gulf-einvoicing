# Developer kit

Everything the web app does with invoices, your own program can do too. You need an API key, and the small
TypeScript library in `packages/client` does the rest.

## Try it in five minutes

1. Start the app (see the README) and log in as an owner.
2. Open **Connect**, then **Open the test company**. It has an invented tax number, and it can never connect
   to ZATCA.
3. Choose **Make a key** and copy it.
4. Run the example. It is made for a UAE company, such as the demo company of `owner@uae.example`.

```bash
GULF_API_KEY=gk_test_... node packages/client/examples/send-invoice.mjs
```

## The library

```ts
import { GulfClient } from '@gulf/client';

const gulf = new GulfClient({
  apiKey: process.env.GULF_API_KEY!,
  baseUrl: 'http://localhost:3000',
});

// The second argument is your own key for this order. If your program crashes and runs again,
// you get the same invoice back and not a second one.
const draft = await gulf.invoices.create({ customerId, lines }, 'order 1001');
const { ok, findings } = await gulf.invoices.check(draft.id);
if (ok) await gulf.invoices.issue(draft.id);
```

| Call                                        | What it does                                |
| ------------------------------------------- | ------------------------------------------- |
| `customers.create`, `customers.list`        | Adds and finds customers                    |
| `products.create`, `products.list`          | Adds and finds products                     |
| `invoices.create(invoice, key?)`            | Saves a draft                               |
| `invoices.check(id)`                        | Finds every mistake, sends nothing          |
| `invoices.issue(id)`                        | Gives the number, signs and sends           |
| `invoices.waitUntilDone(id)`                | Waits for accepted or rejected              |
| `invoices.credit(id, note, key?)`           | Makes a credit note for an accepted invoice |
| `invoices.get(id)`, `invoices.list(filter)` | Reads invoices                              |
| `documents.xml(id)`                         | The official file, exactly as it was sent   |

When the server says no, the library throws a `GulfError` with `status`, `message`, `problems` (wrong fields)
and `findings` (broken invoice rules).

**Trying again.** The library asks again when the server does not answer, but only when that is safe: when it
reads, or when the request has a key that the server recognizes (`Idempotency-Key`). Adding a customer has no
such key, so it is never sent twice by itself.

## What a key can do

- A key can make and send invoices, or only read. You choose that when you make it, and you can limit it to one
  branch.
- A key can never do what a person has to decide: approve a supplier invoice, answer a fraud warning, approve a
  fix, add people, or make another key.
- The app saves only a SHA-256 hash of the key. If you lose the key, make a new one and stop the old one.
- The history shows the name of the key next to each change that it made.
- When the person who made a key loses access, the key stops too.

## Webhooks

Add your address under **Connect, Webhooks**. The app then sends a `POST` with JSON:

```json
{
  "event": "invoice.accepted",
  "createdAt": "2026-12-28T10:00:00.000Z",
  "data": { "invoice": { "id": "…", "number": "INV-000042", "status": "accepted" } }
}
```

| Event                      | When                                  |
| -------------------------- | ------------------------------------- |
| `invoice.issued`           | An invoice got its number             |
| `invoice.accepted`         | The authority or provider accepted it |
| `invoice.rejected`         | It was rejected, with the reasons     |
| `received_invoice.arrived` | A supplier invoice came in            |

Three things your program has to do:

1. **Check the signature** with `verifyWebhook(secret, rawBody, request.headers['x-gulf-signature'])`. The header
   is `t=<seconds>,v1=<hex>`, where the hex is HMAC-SHA256 of `<seconds>.<raw body>`. The library refuses
   messages older than 5 minutes. Use the raw body: JSON that was parsed and written again gives another
   signature.
2. **Answer with 200 quickly**, then do the work.
3. **Expect a message twice, and expect any order.** `x-gulf-message` holds the ID of the message. It stays the
   same when the app sends it again.

If your address does not answer, the app tries again 20 times, for about 10 hours, with longer and longer
waits. After that the message shows as not delivered, and you can send it again by hand.

`packages/client/examples/receive-webhooks.mjs` is a complete receiver:

```bash
WEBHOOK_SECRET=whsec_... node packages/client/examples/receive-webhooks.mjs
```

**Why your address must be public.** A webhook makes our server call an address that somebody typed in. Without
a check, a person could type the address of a private machine next to our server. So the app looks up the
address first, refuses private networks, connects to exactly the address it checked, and follows no redirects.
On your own computer `ALLOW_LOCAL_LINKS=true` turns this check off, so you can try webhooks on localhost.

## Without the library

```bash
curl http://localhost:3000/invoices \
  -H "Authorization: Bearer $GULF_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order 1001" \
  -d '{"customerId":"…","lines":[{"name":"Consulting","unitCode":"HUR","quantity":"1","unitPrice":"350"}]}'
```
