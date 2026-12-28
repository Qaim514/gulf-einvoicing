import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  decisionInput,
  orderChoice,
  purchaseOrderInput,
  receivedQuery,
  signalDecision,
  supplierInput,
} from '@gulf/contracts';
import type { Response } from 'express';
import type { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { CurrentSession, PeopleOnly, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { ReceivedService } from './received.service.js';
import { SuppliersService } from './suppliers.service.js';

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  list(@CurrentSession() session: Session, @Query('search') search?: string) {
    return this.suppliers.list(session, search);
  }
  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.suppliers.get(session, id);
  }
  @Post()
  create(
    @CurrentSession() session: Session,
    @Body(new Zod(supplierInput)) input: z.output<typeof supplierInput>,
  ) {
    return this.suppliers.create(session, input);
  }
  @Put(':id')
  update(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(supplierInput)) input: z.output<typeof supplierInput>,
  ) {
    return this.suppliers.update(session, id, input);
  }
  @Delete(':id')
  async archive(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    await this.suppliers.archive(session, id);
    return { ok: true };
  }
}

@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  list(@CurrentSession() session: Session) {
    return this.orders.list(session);
  }
  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(session, id);
  }
  @Post()
  create(
    @CurrentSession() session: Session,
    @Body(new Zod(purchaseOrderInput)) input: z.output<typeof purchaseOrderInput>,
  ) {
    return this.orders.create(session, input);
  }
  @Put(':id')
  update(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(purchaseOrderInput)) input: z.output<typeof purchaseOrderInput>,
  ) {
    return this.orders.update(session, id, input);
  }
  @HttpCode(200)
  @Post(':id/close')
  close(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.setClosed(session, id, true);
  }
  @HttpCode(200)
  @Post(':id/open')
  open(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.setClosed(session, id, false);
  }
}

@Controller('received')
export class ReceivedController {
  constructor(private readonly received: ReceivedService) {}

  @Get()
  list(
    @CurrentSession() session: Session,
    @Query(new Zod(receivedQuery)) query: z.output<typeof receivedQuery>,
  ) {
    return this.received.list(session, query);
  }
  /** Takes the official XML file itself as the request body, with content type application/xml. */
  @HttpCode(200)
  @Post()
  take(@CurrentSession() session: Session, @Body() body: unknown) {
    if (typeof body !== 'string' || body.trim() === '')
      throw new AppError(400, 'Send the official XML file with content type application/xml.');
    return this.received.take(session, 'upload', body);
  }
  @Get(':id')
  get(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.received.get(session, id);
  }
  @Get(':id/file')
  @Header('content-type', 'application/xml; charset=utf-8')
  async file(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { name, xml } = await this.received.file(session, id);
    response.setHeader('content-disposition', `attachment; filename="${name}"`);
    return xml;
  }
  @HttpCode(200)
  @Post(':id/order')
  chooseOrder(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(orderChoice)) input: z.output<typeof orderChoice>,
  ) {
    return this.received.chooseOrder(session, id, input.orderId);
  }
  @PeopleOnly()
  @HttpCode(200)
  @Post(':id/approve')
  approve(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(decisionInput)) input: z.output<typeof decisionInput>,
  ) {
    return this.received.approve(session, id, input.note);
  }
  @PeopleOnly()
  @HttpCode(200)
  @Post(':id/refuse')
  refuse(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(decisionInput)) input: z.output<typeof decisionInput>,
  ) {
    return this.received.refuse(session, id, input.note);
  }
}

@Controller('signals')
export class SignalsController {
  constructor(private readonly received: ReceivedService) {}

  @PeopleOnly()
  @HttpCode(200)
  @Post(':id/decide')
  decide(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(signalDecision)) input: z.output<typeof signalDecision>,
  ) {
    return this.received.decideSignal(session, id, input.isFine, input.note);
  }
}
