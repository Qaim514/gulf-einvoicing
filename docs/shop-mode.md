# Offline shop mode

![Three sales wait on the shop computer while there is no internet](images/shop.png)

A shop has to sell when the internet is down. In Saudi Arabia that is allowed for consumer invoices: the seller
signs the invoice, gives it to the customer, and reports it to ZATCA within 24 hours. This is how the app does it.

## Try it

The saved page works only in a real build, not in the development server.

```bash
pnpm --filter web build
pnpm --filter web exec vite preview --port 4173   # the API, worker and fake provider run too
```

1. Log in as `owner@saudi.example`, open **Connect, Shop computers**, and add one. You get a code.
2. Open `http://localhost:4173/shop/` and type the code.
3. Turn the network off in the browser's developer tools and load the page again. It still opens.
4. Sell something. The page says how many invoices wait and until when.
5. Turn the network on. The invoices go to the server in order, and from there to the fake provider.

## How it works

**The shop computer is its own unit.** Every Saudi invoice has a counter and the hash of the invoice before it. A
computer without internet cannot ask the server for the next counter. So each shop computer has its own
certificate, its own counter, its own chain and its own number series (`POS1-000001`).

**The private key never leaves the shop computer.** The browser makes the key and sends only the public half,
with a signature over the code as proof. The server answers with a certificate.

**The invoice and the counter are saved together.** Both are written in one transaction of the browser's own
database (IndexedDB), and the receipt appears only after that. Two open windows cannot take the same counter,
because the browser lets one of them write at a time.

**The server decides what is next.** Each answer of the server says which counter it expects. The shop computer
sends from there, the oldest first. A lost answer means only that the same files come again, and the server
recognizes them.

**The server checks, but never changes.** The customer already has the invoice, so the server cannot correct it.
It works out the hash again, checks the signature, the certificate, the counter, the previous hash, the tax
number and the totals, and saves the file exactly as it is. After that it is a normal invoice: the worker reports
it, a rejection sends an email, and the corrected version is signed by the server's own unit.

## What can go wrong

| Problem                                            | What happens                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The computer restarts, or the page is closed       | Everything is still there. The page opens without internet                                 |
| The answer of the server is lost                   | The same files are sent again and nothing is doubled                                       |
| Somebody changes a waiting invoice                 | The hash is different, so the server refuses it and tells the owner                        |
| Somebody copies the browser's data                 | Both copies use the same counter. The server sees two different files and stops the second |
| The owner stops a computer that still has invoices | Sales from before that moment still come in, later ones do not                             |
| The clock is wrong                                 | The page refuses to sell when the clock went back or is far ahead                          |
| Nobody brings the computer online for a day        | The page shows the time limit, and the owner's list says "Offline for a day"               |

`apps/api/test/shop.test.ts` runs the shop's own code against the real server for each of these, except the
restart of the page itself, which was tried by hand in Chrome.

## Limits

- **A lost computer loses its unsent invoices.** They exist only there until it is online. The owner sees the
  last counter that arrived, but not how many came after it.
- **A browser is not a safe place for a key.** Someone with full access to that computer can copy it. A real
  product would use hardware that never gives the key away.
- The certificate is a test certificate from this app. ZATCA gives real ones only to a unit that went through
  its own steps, and those are not built for shop computers.
- Only sales, no returns. A credit note is made in the main app after the sale has arrived.
- Prices are the ones from the last time online.
- The page needs `https://`, or `localhost`. Browsers do not give keys and saved pages to anything else.
