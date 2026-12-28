import { CamelCasePlugin, Kysely, PostgresDialect, type Transaction } from 'kysely';
import pg from 'pg';
import type { DB } from './types.js';

// Dates such as an issue date have no time zone, so keep them as text.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export class Database extends Kysely<DB> {
  constructor(url: string, poolSize = 20) {
    super({
      dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: url, max: poolSize }) }),
      plugins: [new CamelCasePlugin({ maintainNestedObjectKeys: true })],
    });
  }
}
export type Trx = Transaction<DB>;
/** A query can run on its own or inside a transaction. */
export type Db = Kysely<DB>;
