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
import { productInput } from '@gulf/contracts';
import type { z } from 'zod';
import { RecordsService } from '../../common/records.service.js';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';

type Values = z.output<typeof productInput>;

@Injectable()
export class ProductsService extends RecordsService<'products', Values> {
  protected readonly table = 'products';
  protected readonly label = 'The product';
  protected readonly searchIn = ['name', 'description'];

  constructor(db: Database, audit: AuditService) {
    super(db, audit);
  }
}

@BranchPeople()
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  async list(
    @CurrentSession() session: Session,
    @Query('search') search?: string,
    @Query('kind') kind?: string,
  ) {
    const rows = await this.products.list(session, search);
    return kind ? rows.filter((row) => row.kind === kind) : rows;
  }
  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.get(session, id);
  }
  @Post()
  create(@CurrentSession() session: Session, @Body(new Zod(productInput)) input: Values) {
    return this.products.create(session, input);
  }
  @Put(':id')
  update(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(productInput)) input: Values,
  ) {
    return this.products.update(session, id, input);
  }
  @Delete(':id')
  async archive(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    await this.products.archive(session, id);
    return { ok: true };
  }
}
