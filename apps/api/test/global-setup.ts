import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

const base = process.env['TEST_DATABASE_URL'] ?? 'postgres://gulf:gulf@localhost:5432/gulf';

/**
 * Builds one empty database with the real migrations. Each test app gets its own copy, so a
 * worker never touches the work of another test file. Everything is removed at the end.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const name = `gulf_test_${process.pid}_${Date.now()}`;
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
  project.provide('templateUrl', url.href);
  return async () => {
    const { rows } = await admin.query<{ datname: string }>(
      'select datname from pg_database where starts_with(datname, $1)',
      [name],
    );
    for (const { datname } of rows) await admin.query(`drop database ${datname} with (force)`);
    await admin.end();
  };
}

declare module 'vitest' {
  interface ProvidedContext {
    templateUrl: string;
  }
}
