import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  creditNoteInput,
  type InvoiceFields,
  invoiceInput,
  invoiceQuery,
  issueManyInput,
} from '@gulf/contracts';
import type { z } from 'zod';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { CreditNotesService } from '../credit-notes/credit-notes.service.js';
import { ChecksService } from './checks.service.js';
import { DetailsService } from './details.service.js';
import { InvoicesService } from './invoices.service.js';
import { IssueService } from './issue.service.js';

const KEY = 'idempotency-key';

@BranchPeople()
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly details: DetailsService,
    private readonly checks: ChecksService,
    private readonly issuing: IssueService,
    private readonly creditNotes: CreditNotesService,
  ) {}

  @Get()
  list(
    @CurrentSession() session: Session,
    @Query(new Zod(invoiceQuery)) query: z.output<typeof invoiceQuery>,
  ) {
    return this.invoices.list(session, query);
  }

  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.details.get(session, id);
  }

  @Post()
  create(
    @CurrentSession() session: Session,
    @Body(new Zod(invoiceInput)) input: InvoiceFields,
    @Headers(KEY) key?: string,
  ) {
    return this.invoices.create(session, input, key);
  }

  @Put(':id')
  update(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(invoiceInput)) input: InvoiceFields,
  ) {
    return this.invoices.update(session, id, input);
  }

  @Delete(':id')
  async remove(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    await this.invoices.remove(session, id);
    return { ok: true };
  }

  @HttpCode(200)
  @Post(':id/check')
  async check(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return (await this.checks.check(session, id)).result;
  }

  @HttpCode(200)
  @Post(':id/issue')
  issue(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers(KEY) key?: string,
  ) {
    return this.issuing.issue(session, id, key);
  }

  @HttpCode(200)
  @Post('issue-many')
  issueMany(
    @CurrentSession() session: Session,
    @Body(new Zod(issueManyInput)) { ids }: z.output<typeof issueManyInput>,
    @Headers(KEY) key?: string,
  ) {
    return this.issuing.issueMany(session, ids, key);
  }

  @Post(':id/credit-notes')
  credit(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(creditNoteInput)) input: z.output<typeof creditNoteInput>,
    @Headers(KEY) key?: string,
  ) {
    return this.creditNotes.create(session, id, input, key);
  }
}
