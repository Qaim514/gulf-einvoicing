import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { AppError } from '../../common/errors.js';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { IMPORT_COLUMNS, ImportsService } from './imports.service.js';

@BranchPeople()
@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  /** Takes the CSV file itself as the request body, with content type text/csv. */
  @HttpCode(200)
  @Post()
  run(@CurrentSession() session: Session, @Body() body: unknown) {
    if (typeof body !== 'string' || body.trim() === '')
      throw new AppError(400, 'Send a CSV file with content type text/csv.');
    return this.imports.run(session, body);
  }

  @Get('template')
  @Header('content-type', 'text/csv')
  @Header('content-disposition', 'attachment; filename="invoices.csv"')
  template() {
    return `${IMPORT_COLUMNS.join(',')}\n1001,,,consumer,,,,,10,Coffee beans 1 kg,goods,2,H87,85.00,,S,,\n`;
  }
}
