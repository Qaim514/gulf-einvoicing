# The three hardest decisions, and what went wrong

## 1. An invoice and a file are two different things

A rejected Saudi invoice keeps its number, but the next try needs a new ID, a new counter and a new hash. The rejected file stays in the chain for good. One row for each invoice cannot hold that.

So an invoice has many `documents`, and a document has many `submissions`. A document is locked by a database trigger the moment it exists. A finished submission is locked too, which is also why a second answer from the provider cannot change anything.

## 2. "No reply" is not "rejected"

After a timeout nobody knows whether the file arrived. Making a new file could create a second invoice at the tax authority. So the app sends exactly the same bytes again, with the same ID, and waits twice as long each time.

What must be sent is saved in PostgreSQL in the same transaction as the invoice. Redis only shares out the work. If Redis loses everything, the worker finds the work again within a second.

## 3. The database gives out numbers and places in the chain

An invoice number may have no gap, and two Saudi documents may never follow the same one. A PostgreSQL sequence leaves gaps after an error, and a lock in Redis can expire at the wrong moment. So the app locks the rows with the next number and the last hash, and does everything in one transaction: number, file, signature, chain and first sending job. If any step fails, the number is given back.

The price is that invoices of one unit are made one after the other. Rows are always locked in the same order, so two requests can never block each other.

## What went wrong

- **A stopped worker blocked its chain for half a minute.** The queue library waited 30 seconds before it gave the job to another worker. The database already decides who may send a file, so the lock can be short. It is 10 seconds now.
- **The unit code PCE looked fine for a long time.** Most examples use it, and the Saudi rules accept it. The official UAE rule file refused it. Now the app offers only codes from the official list.
- **The UAE rules changed while the project was being built.** PINT AE 1.0.5 became mandatory on 3 December 2026. The rule files are now picked by issue date, so old invoices are still checked with the old version.
- **Two approvals at the same moment stopped each other.** Each one locked its own invoice first and then waited for the other's. A test with two approvals at once found it. Now approvals of one company wait in one line.
- **Empty boxes in the web form broke half-finished drafts.** The API tests sent no value, but a real browser sends empty text. Clicking through the app found it, and now a test sends the same thing as the browser.
