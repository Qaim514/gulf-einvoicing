# Gulf e-invoicing

[![Check](https://github.com/Qaim514/gulf-einvoicing/actions/workflows/check.yaml/badge.svg)](https://github.com/Qaim514/gulf-einvoicing/actions/workflows/check.yaml)

An app that turns a normal invoice into the official electronic format for Saudi Arabia (ZATCA) and the UAE (PINT AE), checks it, sends it and keeps proof of what happened.

**This is a portfolio project. It must not send real invoices, and nothing here is tax advice.** See [what it is not](#what-it-is-not).

![An accepted invoice with its timeline](docs/images/invoice.png)

## Start it on your computer

You need Node.js 22.18 or newer, pnpm 10, Docker and OpenSSL.

```sh
pnpm install
pnpm setup:env            # makes .env with new secrets and free ports
docker compose up -d      # PostgreSQL, Redis and a mailbox for tests
pnpm rules:fetch          # downloads the official rule files
pnpm build
pnpm db:migrate
pnpm dev                  # keep this running
pnpm db:seed              # in a second window: invented companies
```

Open http://localhost:5173 and log in as `owner@saudi.example` or `owner@uae.example`. The password is `demo-password`. Emails arrive at http://localhost:8025.

To run everything in containers instead: `pnpm setup:env`, then `docker compose -f deploy/compose.yaml up --build`, then open http://localhost:8080. For the invented companies, choose a password:

```sh
docker compose -f deploy/compose.yaml exec -e DEMO_PASSWORD=<your password> api node apps/api/dist/seed.js
```

## What it can do

- **Make and send invoices.** Drafts, checks in plain language, credit notes, PDF with the XML inside, QR code, CSV import, late warnings by email. Every change is in the history.
- **Repair.** When an invoice is rejected, the app explains why and suggests a fix. A person approves each fix, and no fix can change an amount.
- **Compare.** The app compares its invoices with the provider's list and finds lost, doubled and changed ones. It also checks old invoices against a newer version of the rules.
- **Buy.** Supplier invoices come in, are compared with the purchase order, and wait for a second person when something looks like fraud: a new bank account, a copy, a strange tax number.
- **Sell offline.** A Saudi shop computer signs consumer invoices without internet and reports them in order later. See [shop mode](docs/shop-mode.md).
- **Connect.** API keys, signed webhooks, a test company and a [small TypeScript library](docs/developers.md). Invoices also come in from [Odoo and Shopify](docs/links.md).
- **Grow.** Several companies and branches in one login, each with its own data, numbers and chain. See [100,000 invoices a day](docs/high-volume.md).

## Try to break it

1. Open **Test provider** and choose **Go silent**.
2. Send an invoice. The app sends the same file again, with longer waits.
3. Choose **Accept** again. The invoice is accepted, and the provider saw one file, not two.

## How it works

```
web (React)  ->  api (NestJS)  ->  PostgreSQL     invoices, files, chain, work to do
                                ->  Redis          shares out the work
                 worker         ->  ZATCA sandbox or the fake provider
```

| Folder                | What is inside                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `packages/core`       | Tax maths, rules, Saudi and UAE files, signing, QR code and the chain check. No database and no network.            |
| `packages/validators` | Runs the official rule files in Node.js, without Java.                                                              |
| `packages/contracts`  | The shape of each request, shared by the web app and the API.                                                       |
| `packages/client`     | The library for other programs, with two examples.                                                                  |
| `apps/api`            | The API and the worker.                                                                                             |
| `apps/web`            | The web app, and the shop page that works offline.                                                                  |
| `apps/fake-provider`  | Plays the UAE provider and ZATCA: accept, reject, delay, silent, answer twice, out of order. Also Odoo and Shopify. |
| `database/migrations` | The tables, and the locks that guard finished records.                                                              |
| `docs`                | [The three hardest decisions](docs/decisions.md) and [every rule with its source](docs/rules.md).                   |

## Failure tests

`pnpm test` runs these against a real PostgreSQL and a real Redis. The worker test stops a real process with SIGKILL. One test also needs `xmllint`, which is in the package `libxml2-utils` on Ubuntu.

| What breaks                                                         | What happens                                                                             |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The same request arrives 1,000 times at once                        | One invoice exists, and all 1,000 answers are the same                                   |
| 1,000 invoices are issued at once                                   | Numbers 1 to 1,000, no gap, no repeat, one unbroken chain                                |
| 50 people issue at the same moment, and 10 invoices have mistakes   | 40 numbers without a gap, the chain is unbroken                                          |
| The worker is killed three times while it sends 60 invoices         | All 60 are accepted, each with one file                                                  |
| The provider goes silent                                            | The same file goes again, and each wait is twice as long                                 |
| The provider answers twice, and the second answer says the opposite | The second answer changes nothing                                                        |
| An invoice is rejected                                              | The new try has a new ID, counter and hash, and the chain goes on from the rejected file |
| Someone edits an old XML file in the database                       | The chain check names the file                                                           |
| A 24-hour limit is close                                            | One email goes out before it passes                                                      |
| Two people approve invoices for the same order at once              | Both are counted, and the order is not used twice                                        |
| A shop computer sends its offline sales twice                       | Each sale has one invoice, and the chain is unbroken                                     |
| Two people start the same Odoo import at once                       | Each invoice comes in once                                                               |

## ZATCA's sandbox

The app talks to ZATCA's public test system. On 29 December 2026 the sandbox accepted 24 of 24 correct test files and refused 10 of 10 that were wrong on purpose. The first run also found two mistakes in the app: the stamp of a consumer invoice was written with other spaces than the ones that were hashed, and the sample invoice for a new unit had the same tax number for seller and buyer. [The full results, and what they do not prove](docs/sandbox.md).

```sh
pnpm sandbox       # sends the test files and writes docs/sandbox.md
pnpm sandbox:app   # sends invoices through the whole app
```

## What it is not

- It is not an approved provider and must not handle real invoices.
- The UAE provider is a fake one that is part of this project. The links to Odoo and Shopify were tested against pretend systems made from their official guides.
- Passing the official rule files or the sandbox does not mean official approval.
- Test certificates and keys stay out of Git. They are saved in `secrets/`. A real product would use a key vault.
- An email can go out twice if the worker stops in the moment between sending it and saving that it was sent.

## Optional: help with unknown error codes

The fix library explains the known error codes. For a code that it does not know, the app can ask the Claude API for an explanation. This is off by default, names and amounts are not sent, and a person approves each fix. To turn it on, set `AI_HELPER=true` in `.env` and sign in:

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

It uses the model Claude Opus 5.6, and Anthropic keeps that data for 30 days.
