import { reconciliationInput } from '@gulf/contracts';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { ReconciliationsService } from './reconciliations.service.js';

type Period = z.output<typeof reconciliationInput>;

@Controller('reconciliations')
export class ReconciliationsController {
  constructor(private readonly reconciliations: ReconciliationsService) {}

  @Get()
  list(@CurrentSession() session: Session) {
    return this.reconciliations.list(session);
  }

  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.reconciliations.get(session, id);
  }

  /** Compares with the provider's list, or with the saved replies in Saudi Arabia. */
  @Post()
  run(@CurrentSession() session: Session, @Body(new Zod(reconciliationInput)) period: Period) {
    return this.reconciliations.run(session, period);
  }

  /** Compares with a CSV file that has the columns number and total. */
  @Post('file')
  runFile(
    @CurrentSession() session: Session,
    @Query(new Zod(reconciliationInput)) period: Period,
    @Body() csv: unknown,
  ) {
    if (typeof csv !== 'string' || !csv.trim()) throw new AppError(400, 'Send a CSV file.');
    return this.reconciliations.runFile(session, period, csv);
  }
}
