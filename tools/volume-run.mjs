// Measures how many invoices this computer can issue, sign, send and get accepted, with several
// servers and workers next to each other. It makes its own database and removes it at the end.
//   pnpm build && pnpm volume            one minute
//   pnpm volume --seconds 600 --workers 4 --branches 20
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runner } from 'node-pg-migrate';
import pg from 'pg';

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '40' },
    servers: { type: 'string', default: '2' },
    workers: { type: 'string', default: '3' },
    branches: { type: 'string', default: '8' },
    /** Invoices that are already in the database, so the tables have a real size. */
    before: { type: 'string', default: '100000' },
    /** Runs the official ZATCA files before each invoice is issued, like the real app. */
    official: { type: 'string', default: 'true' },
  },
});
const [seconds, servers, workers, branches, before] = [
  values.seconds,
  values.servers,
  values.workers,
  values.branches,
  values.before,
].map(Number);

const root = fileURLToPath(new URL('..', import.meta.url));
const base = new URL(process.env.DATABASE_URL ?? 'postgres://gulf:gulf@localhost:5432/gulf');
const name = `gulf_volume_${process.pid}`;
const admin = new pg.Client(new URL('/postgres', base).href.replace(/^http/, 'postgres'));
const url = new URL(base);
url.pathname = `/${name}`;
const secrets = mkdtempSync(join(tmpdir(), 'gulf-volume-'));
const children = [];
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const secret = randomBytes(32).toString('hex');
const fakePort = await freePort();
const ports = await Promise.all(Array.from({ length: servers }, freePort));
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  DATABASE_POOL: '10',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
  QUEUE_PREFIX: name,
  SESSION_SECRET: secret,
  PROVIDER_SECRET: secret,
  SECRETS_DIR: secrets,
  FAKE_PROVIDER_URL: `http://localhost:${fakePort}`,
  FAKE_PROVIDER_PORT: String(fakePort),
  SMTP_URL: 'smtp://localhost:1',
};
const start = (file, more) => {
  const child = spawn(process.execPath, [join(root, file)], {
    env: { ...env, ...more },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  children.push(child);
};
const waitFor = async (address) => {
  for (let count = 0; count < 100; count += 1) {
    if (
      await fetch(address).then(
        ({ ok }) => ok,
        () => false,
      )
    )
      return;
    await sleep(200);
  }
  throw new Error(`${address} did not start.`);
};

let cookie = '';
const call = async (port, path, body, headers = {}) => {
  const response = await fetch(`http://localhost:${port}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, 'content-type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  });
  const set = response.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const answer = await response.json();
  if (!response.ok) throw new Error(`${path}: ${JSON.stringify(answer)}`);
  return answer;
};

async function run(db) {
  start('apps/fake-provider/dist/main.js', { OFFICIAL_CHECKS: 'false' });
  for (const port of ports)
    start('apps/api/dist/main.js', { PORT: String(port), OFFICIAL_CHECKS: values.official });
  for (let count = 0; count < workers; count += 1) start('apps/api/dist/worker.js', {});
  await Promise.all([...ports, fakePort].map((port) => waitFor(`http://localhost:${port}/health`)));

  const address = {
    street: 'Prince Sultan Street',
    buildingNumber: '2322',
    district: 'Al Murabba',
    city: 'Riyadh',
    postalCode: '23333',
  };
  await call(ports[0], '/auth/register', {
    company: {
      country: 'SA',
      legalName: 'Volume Test',
      taxNumber: '310122393500003',
      registrationScheme: 'CRN',
      registrationNumber: '1010010000',
      ...address,
    },
    fullName: 'Volume Test',
    email: 'volume@example.com',
    password: randomUUID(),
  });
  const { id: customerId } = await call(ports[0], '/customers', {
    type: 'business',
    legalName: 'Hijaz Trading',
    taxNumber: '399999999900003',
    country: 'SA',
    ...address,
  });
  const ids = [(await call(ports[0], '/branches'))[0].id];
  for (let count = 2; count <= branches; count += 1)
    ids.push((await call(ports[0], '/branches', { name: `Branch ${count}`, code: `B${count}` })).id);

  if (before > 0) await fill(db, before);

  // Each lane works like one cash desk: it makes 10 drafts, issues them, and starts again.
  const draft = {
    paymentMeansCode: '10',
    lines: [
      {
        name: 'Consulting',
        description: 'Consulting by the hour',
        unitCode: 'HUR',
        quantity: '2.5',
        unitPrice: '350',
      },
      {
        name: 'Printer',
        kind: 'goods',
        unitCode: 'H87',
        quantity: '1',
        unitPrice: '620.50',
        discountAmount: '20.50',
      },
    ],
  };
  const started = performance.now();
  const end = started + seconds * 1000;
  let issued = 0;
  await Promise.all(
    Array.from({ length: Math.max(ids.length, 8) }, async (_, lane) => {
      const port = ports[lane % ports.length];
      const branchId = ids[lane % ids.length];
      while (performance.now() < end) {
        const drafts = await Promise.all(
          Array.from({ length: 10 }, (_, index) =>
            call(port, '/invoices', {
              ...draft,
              branchId,
              ...(index % 2 ? { buyerType: 'consumer' } : { customerId }),
            }),
          ),
        );
        const answers = await call(
          port,
          '/invoices/issue-many',
          { ids: drafts.map(({ id }) => id) },
          { 'idempotency-key': randomUUID() },
        );
        const bad = answers.find((answer) => !answer.number);
        if (bad) throw new Error(bad.message);
        issued += answers.length;
      }
    }),
  );
  const issueSeconds = (performance.now() - started) / 1000;
  const isDone = async () =>
    (
      await db.query(
        `select count(*)::int as n from submissions where result in ('queued', 'sending', 'no_reply')`,
      )
    ).rows[0].n === 0;
  while (!(await isDone())) await sleep(100);
  const allSeconds = (performance.now() - started) / 1000;

  // The proof that every chain stayed in order: no file was sent before the one in front of it was answered.
  const { rows } = await db.query(`
    with sent as (
      select s.*, d.created_at as issued_at,
        lag(s.finished_at) over (partition by s.unit_id order by s.counter) as answer_before,
        lag(s.counter) over (partition by s.unit_id order by s.counter) as counter_before
      from submissions s join documents d on d.id = s.document_id
      where s.unit_id in (select id from units where name <> 'Old'))
    select count(*)::int as sent,
      count(*) filter (where result = 'accepted')::int as accepted,
      count(*) filter (where sent_at < answer_before)::int as out_of_order,
      count(*) filter (where counter <> coalesce(counter_before, 0) + 1)::int as gaps,
      round(percentile_cont(0.5) within group (order by extract(epoch from finished_at - issued_at))::numeric, 2) as middle,
      round(percentile_cont(0.95) within group (order by extract(epoch from finished_at - issued_at))::numeric, 2) as slow
    from sent`);
  const units = (await call(ports[0], '/units')).filter((unit) => unit.name !== 'Old');
  const chains = await Promise.all(units.map((unit) => call(ports[0], `/units/${unit.id}/chain`)));
  const size = await db.query('select pg_size_pretty(pg_database_size(current_database())) as size');
  const perSecond = rows[0].accepted / allSeconds;
  console.log(
    JSON.stringify(
      {
        computer: `${cpus().length} CPU cores, everything on one computer`,
        servers,
        workers,
        chains: units.length,
        officialChecks: values.official === 'true',
        invoicesBefore: before,
        databaseSize: size.rows[0].size,
        issued,
        accepted: rows[0].accepted,
        secondsIssuing: Math.round(issueSeconds),
        secondsUntilAllAccepted: Math.round(allSeconds),
        acceptedPerSecond: Number(perSecond.toFixed(1)),
        perDayAtThisSpeed: Math.round(perSecond * 86_400),
        hoursFor100000: Number((100_000 / perSecond / 3600).toFixed(2)),
        secondsFromIssueToAnswer: { middle: Number(rows[0].middle), slowest5Percent: Number(rows[0].slow) },
        sentOutOfOrder: rows[0].out_of_order,
        gapsInChains: rows[0].gaps,
        chainsUnbroken: chains.every((chain) => chain.ok),
      },
      null,
      2,
    ),
  );
}

/** Puts finished invoices of an old unit into the tables, so the run does not start in an empty database. */
async function fill(db, count) {
  await db.query('begin');
  await db.query(`insert into units (company_id, branch_id, name, mode, last_counter)
    select company_id, id, 'Old', 'test', ${count} from branches where is_main`);
  // The newest unit signs, so the old one must look older.
  await db.query(`update units set created_at = now() - interval '1 year' where name = 'Old'`);
  await db.query(`create temp table old on commit drop as
    select uuidv7() as invoice_id, uuidv7() as document_id, n from generate_series(1, ${count}) n`);
  const line = `1000.00, 0, 1000.00, 150.00, 1150.00, 150.00, 1150.00`;
  await db.query(`insert into invoices (id, company_id, branch_id, created_by, type, status, buyer_type, number, currency,
      issue_date, issued_at, supply_date, seller_snapshot,
      line_total, discount_total, taxable_total, tax_total, grand_total, tax_total_local, grand_total_local)
    select o.invoice_id, b.company_id, b.id, m.user_id, 'invoice', 'accepted', 'consumer', 'OLD-' || o.n, 'SAR',
      current_date - 1, now() - interval '1 day', current_date - 1, '{}', ${line}
    from old o, branches b join memberships m on m.company_id = b.company_id where b.is_main`);
  await db.query(`insert into documents (id, company_id, invoice_id, format, uuid, unit_id, counter, previous_hash, hash, xml)
    select o.document_id, u.company_id, o.invoice_id, 'SA_UBL', gen_random_uuid(), u.id, o.n, 'x' || o.n, 'x' || (o.n + 1),
      convert_to(repeat(md5(o.n::text), 250), 'UTF8')
    from old o, units u where u.name = 'Old'`);
  await db.query(`insert into submissions (company_id, document_id, unit_id, counter, try_number, channel, result, sent_at, finished_at)
    select u.company_id, o.document_id, u.id, o.n, 1, 'sa_reporting', 'accepted', now() - interval '1 day', now() - interval '1 day'
    from old o, units u where u.name = 'Old'`);
  await db.query('commit');
  await db.query('analyze');
}

await admin.connect();
await admin.query(`create database ${name}`);
const db = new pg.Client(url.href);
try {
  await runner({
    databaseUrl: url.href,
    dir: join(root, 'database/migrations'),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => undefined,
  });
  await db.connect();
  await run(db);
} finally {
  for (const child of children) child.kill('SIGTERM');
  await Promise.all(
    children.map((child) => child.exitCode ?? new Promise((resolve) => child.once('exit', resolve))),
  );
  await db.end();
  await admin.query(`drop database ${name} with (force)`);
  await admin.end();
  rmSync(secrets, { recursive: true, force: true });
}
