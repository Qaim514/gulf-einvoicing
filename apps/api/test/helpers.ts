import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { inject } from 'vitest';
import { FakeProvider } from '../../fake-provider/src/server.js';
import { AppModule } from '../src/app.module.js';
import { setUp } from '../src/app.js';
import { type Config, loadConfig } from '../src/config/config.js';
import { Database } from '../src/database/database.js';
import { startWorker } from '../src/modules/submissions/worker-loop.js';

export const SECRET = 'test-secret-test-secret-test-secret';

export interface TestApp {
  app: NestExpressApplication;
  config: Config;
  db: Database;
  url: string;
  provider: FakeProvider;
  /** Starts a worker like the real one. It also stops when the test file ends. */
  worker: () => { stop: () => Promise<void> };
  stop: () => Promise<void>;
}

/** The whole app, with a real PostgreSQL, a real Redis and the fake provider. */
export async function startApp(
  settings: Record<string, string> = {},
  provider = new FakeProvider({ secret: SECRET }),
): Promise<TestApp> {
  const providerServer = await provider.listen(0);
  // The provider calls back to the app, so the app's address must be known before it starts.
  const port = await freePort();
  provider.options.appUrl = `http://localhost:${port}`;
  const config = loadConfig({
    DATABASE_URL: await copyDatabase(),
    REDIS_URL: process.env['TEST_REDIS_URL'] ?? 'redis://localhost:6379',
    QUEUE_PREFIX: `test-${randomUUID()}`,
    SESSION_SECRET: SECRET,
    PROVIDER_SECRET: SECRET,
    SECRETS_DIR: mkdtempSync(join(tmpdir(), 'gulf-secrets-')),
    OFFICIAL_CHECKS: 'false',
    FAKE_PROVIDER_URL: `http://localhost:${(providerServer.address() as AddressInfo).port}`,
    ZATCA_SANDBOX_URL: `http://localhost:${(providerServer.address() as AddressInfo).port}/zatca`,
    API_URL: `http://localhost:${port}`,
    SWEEP_MS: '100',
    SEND_TIMEOUT_MS: '400',
    ANSWER_TIMEOUT_MS: '800',
    RETRY_BASE_MS: '100',
    WORKER_LOCK_MS: '1000',
    ALLOW_LOCAL_LINKS: 'true',
    ...settings,
  });
  const module = await Test.createTestingModule({ imports: [AppModule.with(config)] }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ rawBody: true, logger: ['error'] });
  setUp(app, config);
  await app.listen(port);
  const workers: { stop: () => Promise<void> }[] = [];
  return {
    app,
    config,
    db: app.get(Database),
    url: `http://localhost:${port}`,
    provider,
    worker: () => {
      const worker = startWorker(app);
      workers.push(worker);
      return worker;
    },
    stop: async () => {
      await Promise.all(workers.map((worker) => worker.stop()));
      await app.close();
      providerServer.closeAllConnections();
      providerServer.close();
    },
  };
}

async function copyDatabase(): Promise<string> {
  const url = new URL(inject('templateUrl'));
  const template = url.pathname.slice(1);
  const name = `${template}_${randomUUID().slice(0, 8)}`;
  url.pathname = '/postgres';
  const admin = new pg.Client(url.href);
  await admin.connect();
  await admin.query(`create database ${name} template ${template}`);
  await admin.end();
  url.pathname = `/${name}`;
  return url.href;
}

async function freePort(): Promise<number> {
  const { createServer } = await import('node:net');
  return new Promise((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

export interface Answer {
  status: number;
  body: any;
  text: string;
}
/** A small browser: it keeps the login cookie. */
export class Client {
  private cookie = '';
  constructor(private readonly url: string) {}

  async call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    const isText = typeof body === 'string';
    const textType = isText && body.startsWith('<') ? 'application/xml' : 'text/csv';
    const response = await fetch(this.url + path, {
      method,
      headers: {
        cookie: this.cookie,
        ...(body === undefined ? {} : { 'content-type': isText ? textType : 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
    });
    const set = response.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const text = await response.text();
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    return { status: response.status, body: parsed, text };
  }
  get = (path: string) => this.call('GET', path);
  post = (path: string, body: unknown = {}, headers?: Record<string, string>) =>
    this.call('POST', path, body, headers);
  put = (path: string, body: unknown) => this.call('PUT', path, body);
  patch = (path: string, body: unknown) => this.call('PATCH', path, body);
  delete = (path: string) => this.call('DELETE', path);
  issue = (id: string, key: string = randomUUID()) =>
    this.post(`/invoices/${id}/issue`, {}, { 'idempotency-key': key });
}

let count = 0;
/** Tax numbers must be unique, so each test company gets the next one. */
const nextNumber = () =>
  String(process.pid * 1000 + ++count)
    .padStart(9, '0')
    .slice(-9);

export const PASSWORD = 'a long test password';
export const saudiCompany = () => ({
  country: 'SA',
  legalName: 'Najd Software',
  legalNameAr: 'شركة نجد للبرمجيات',
  taxNumber: `3${nextNumber()}00003`,
  registrationScheme: 'CRN',
  registrationNumber: '1010010000',
  street: 'Prince Sultan Street',
  buildingNumber: '2322',
  district: 'Al Murabba',
  city: 'Riyadh',
  postalCode: '23333',
});
export const uaeCompany = () => ({
  country: 'AE',
  legalName: 'Creek Software LLC',
  taxNumber: `1${nextNumber()}00003`,
  registrationScheme: 'TL',
  registrationNumber: '123456',
  registrationAuthority: 'Dubai Economy and Tourism',
  bankAccount: 'AE070331234567890123456',
  street: 'Al Khaleej Street',
  city: 'Dubai',
  regionCode: 'DXB',
});
export const saudiBuyer = {
  type: 'business',
  legalName: 'Hijaz Trading',
  taxNumber: '399999999800003',
  street: 'Salah Al Din',
  buildingNumber: '1111',
  district: 'Al Murooj',
  city: 'Jeddah',
  postalCode: '12222',
  country: 'SA',
};
export const uaeBuyer = {
  type: 'business',
  legalName: 'Corniche Trading LLC',
  taxNumber: '100765432100003',
  registrationScheme: 'TL',
  registrationNumber: '654321',
  registrationAuthority: 'Abu Dhabi Department of Economic Development',
  street: 'Corniche Road',
  city: 'Abu Dhabi',
  regionCode: 'AUH',
  country: 'AE',
};
export const line = {
  kind: 'service',
  name: 'Consulting',
  description: 'Consulting by the hour',
  unitCode: 'HUR',
  quantity: '2',
  unitPrice: '100',
};

export interface TestCompany {
  client: Client;
  email: string;
  customerId: string;
  /** A complete draft that is ready to send. */
  draft: (change?: object) => Promise<string>;
}

export async function newCompany(
  test: TestApp,
  country: 'SA' | 'AE',
  change: object = {},
): Promise<TestCompany> {
  const client = new Client(test.url);
  const email = `owner-${randomUUID()}@example.com`;
  const company = { ...(country === 'SA' ? saudiCompany() : uaeCompany()), ...change };
  const made = await client.post('/auth/register', {
    company,
    fullName: 'Test Owner',
    email,
    password: PASSWORD,
  });
  if (made.status !== 201) throw new Error(made.text);
  const customer = await client.post('/customers', country === 'SA' ? saudiBuyer : uaeBuyer);
  const customerId = customer.body.id as string;
  const base =
    country === 'SA'
      ? { customerId, paymentMeansCode: '10', lines: [line] }
      : { customerId, paymentMeansCode: '30', dueDate: '2030-01-01', lines: [line] };
  return {
    client,
    email,
    customerId,
    draft: async (change = {}) => {
      const answer = await client.post('/invoices', { ...base, ...change });
      if (answer.status !== 201) throw new Error(answer.text);
      return answer.body.id as string;
    },
  };
}

/** Waits until something is true, and fails with a clear message when it never is. */
export async function until(
  what: string,
  check: () => Promise<boolean> | boolean,
  timeoutMs = 20_000,
): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`This never happened: ${what}`);
    await sleep(25);
  }
}
export const untilStatus = (company: TestCompany, id: string, status: string) =>
  until(
    `invoice is ${status}`,
    async () => (await company.client.get(`/invoices/${id}`)).body.invoice.status === status,
  );
