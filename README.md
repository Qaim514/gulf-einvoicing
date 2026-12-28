# Gulf e-invoicing

An app that turns a normal invoice into the official electronic format for Saudi Arabia (ZATCA) and the UAE (PINT AE), checks it, sends it and keeps proof of what happened.

**This is a portfolio project. It must not send real invoices, and nothing here is tax advice.** See [what it is not](#what-it-is-not).

![An accepted invoice with its timeline](docs/images/invoice.png)

## Start it on your computer

You need Node.js 22.18 or newer, pnpm 10, Docker and OpenSSL.

```sh
docker compose up -d      # PostgreSQL, Redis and a mailbox for tests
pnpm install
pnpm setup:env            # makes .env with new secrets
pnpm rules:fetch          # downloads the official rule files
pnpm build
pnpm db:migrate
pnpm dev                  # keep this running
pnpm db:seed              # in a second window: invented companies
```

Open http://localhost:5173 and log in as `owner@saudi.example` or `owner@uae.example`. The password is `demo-password`. Emails arrive at http://localhost:8025.

To run everything in containers instead: `pnpm setup:env`, then `docker compose -f deploy/compose.yaml up --build`, then open http://localhost:8080.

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

| Folder                | What is inside                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `packages/core`       | Tax maths, rules, Saudi and UAE files, signing, QR code and the chain check. No database and no network. |
| `packages/validators` | Runs the official rule files in Node.js, without Java.                                                   |
| `packages/contracts`  | The shape of each request, shared by the web app and the API.                                            |
| `apps/api`            | The API and the worker.                                                                                  |
| `apps/web`            | The web app.                                                                                             |
| `apps/fake-provider`  | Plays the UAE provider and ZATCA: accept, reject, delay, silent, answer twice, out of order.             |
| `database/migrations` | The tables, and the locks that guard finished records.                                                   |
| `docs`                | [The three hardest decisions](docs/decisions.md) and [every rule with its source](docs/rules.md).        |

## Failure tests

`pnpm test` runs these against a real PostgreSQL and a real Redis. The worker test stops a real process with SIGKILL.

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

## What it is not

- It is not an approved provider and must not handle real invoices.
- The UAE provider is a fake one that is part of this project.
- Passing the official rule files or the sandbox does not mean official approval.
- Test certificates and keys stay out of Git. They are saved in `secrets/`. A real product would use a key vault.
- An email can go out twice if the worker stops in the moment between sending it and saving that it was sent.
