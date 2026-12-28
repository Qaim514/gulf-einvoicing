import { Controller, Get } from '@nestjs/common';
import { sql } from 'kysely';
import { AppError } from '../common/errors.js';
import { Public } from '../common/session.js';
import { Database } from '../database/database.js';

@Controller('health')
export class HealthController {
  constructor(private readonly db: Database) {}

  @Public()
  @Get()
  async check() {
    try {
      await sql`select 1`.execute(this.db);
      return { ok: true };
    } catch {
      throw new AppError(503, 'The database does not answer.');
    }
  }
}
