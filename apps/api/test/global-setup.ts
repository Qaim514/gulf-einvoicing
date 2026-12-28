import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

const base = process.env['TEST_DATABASE_URL'] ?? 'postgres://gulf:gulf@localhost:5432/gulf';

/** Makes an empty database for this run, builds it with the real migrations and removes it at the end. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const name = `gulf_test_${Date.now()}`;
  const admin = new pg.Client(base);
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  await runner({
    databaseUrl: url.href,
    dir: fileURLToPath(new URL('../../../database/migrations', import.meta.url)),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    log: () => undefined,
  });
  project.provide('databaseUrl', url.href);
  return async () => {
    await admin.query(`drop database ${name} with (force)`);
    await admin.end();
  };
}

declare module 'vitest' {
  interface ProvidedContext {
    databaseUrl: string;
  }
}
