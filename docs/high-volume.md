# 100,000 invoices a day

100,000 invoices a day is a little more than one invoice a second. Shops do not spread their work evenly, so the question is how fast the app is in its busiest hour, and whether every Saudi chain stays in order while several workers send at the same time.

## What was measured

Measured on 28 December 2026 with `pnpm volume`. Everything ran on one computer with 4 CPU cores: PostgreSQL, Redis, 2 servers, 3 workers, the fake ZATCA and the tool itself. The database already held 100,000 finished invoices. The invoices came from 8 branches, so there were 8 chains. Half were for businesses and half for consumers.

|                                                 | With the official rule files | Without them |
| ----------------------------------------------- | ---------------------------: | -----------: |
| Length of the run                               |                         42 s |         30 s |
| Invoices accepted                               |                          730 |        3,500 |
| Accepted each second                            |                         17.5 |        114.9 |
| Time for 100,000 invoices at this speed         |                    1.6 hours |   15 minutes |
| From issue to answer, middle value              |                       0.58 s |       0.20 s |
| From issue to answer, 95 of 100 are faster than |                       1.48 s |       0.38 s |
| Files sent before the one in front of it        |                            0 |            0 |
| Gaps in a chain                                 |                            0 |            0 |

The time for 100,000 invoices is worked out from the measured speed. A full run of 100,000 was not done. The fake ZATCA answers at once, and the real one will take longer.

## What this shows

- With the official check, one small computer reaches about 15 times the speed that the day needs on average.
- The official rule files take most of the time. They run in the server before the invoice gets its number, so more servers make it faster.
- One chain can only send one file at a time, because ZATCA must see them in order. If ZATCA needs half a second for each answer, one unit can send about 170,000 files in 24 hours. A busy company spreads its work over more units.

## How several workers share the work

- A worker takes a whole chain, not a single file. The job in Redis has the name of the chain, so the same chain is never in the queue twice.
- If two workers still get the same chain, only one of them can turn a file from "queued" to "sending" in PostgreSQL. The other one stops.
- A chain waits at the first file without an answer. The other chains go on.

Start more workers with:

```sh
docker compose -f deploy/compose.yaml up --scale worker=4
```

Measure your own computer with `pnpm build && pnpm volume`. The options `--seconds`, `--servers`, `--workers`, `--branches` and `--official false` change the run. The tool makes its own database and removes it at the end.
