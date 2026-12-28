import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { customerInput } from '@gulf/contracts';
import { UAE_ADDRESS_SCHEME, uaeTin } from '@gulf/core';
import type { z } from 'zod';
import { RecordsService } from '../../common/records.service.js';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Database, type Trx } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';

type Values = z.output<typeof customerInput>;

/** A UAE customer's address on the network follows from the tax number, so fill it in. */
const complete = (values: Values): Values =>
  values.country === 'AE' && values.taxNumber && !values.electronicAddress
    ? { ...values, electronicAddressScheme: UAE_ADDRESS_SCHEME, electronicAddress: uaeTin(values.taxNumber) }
    : values;

const withWarnings = <T extends { type: string; taxNumber: string | null }>(row: T) => ({
  ...row,
  warnings:
    row.type === 'business' && !row.taxNumber
      ? [
          {
            field: 'taxNumber',
            message: 'This business has no tax number. Ask for it before you send an invoice.',
          },
        ]
      : [],
});

@Injectable()
export class CustomersService extends RecordsService<'customers', Values> {
  protected readonly table = 'customers';
  protected readonly label = 'The customer';
  protected readonly searchIn = ['legalName', 'taxNumber', 'email'];

  constructor(db: Database, audit: AuditService) {
    super(db, audit);
  }

  override insert(trx: Trx, session: Session, values: Values) {
    return super.insert(trx, session, complete(values));
  }
  override update(session: Session, id: string, values: Values | { archivedAt: Date }, action?: string) {
    return super.update(session, id, 'archivedAt' in values ? values : complete(values), action);
  }
}

@BranchPeople()
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  async list(@CurrentSession() session: Session, @Query('search') search?: string) {
    return (await this.customers.list(session, search)).map(withWarnings);
  }
  @Get(':id')
  async get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return withWarnings(await this.customers.get(session, id));
  }
  @Post()
  async create(@CurrentSession() session: Session, @Body(new Zod(customerInput)) input: Values) {
    return withWarnings(await this.customers.create(session, input));
  }
  @Put(':id')
  async update(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(customerInput)) input: Values,
  ) {
    return withWarnings(await this.customers.update(session, id, input));
  }
  @Delete(':id')
  async archive(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    await this.customers.archive(session, id);
    return { ok: true };
  }
}
