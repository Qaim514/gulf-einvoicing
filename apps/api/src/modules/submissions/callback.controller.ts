import { Controller, Headers, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import { isSigned } from '@gulf/core';
import type { Request } from 'express';
import { AppError, notFound } from '../../common/errors.js';
import { Public } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { z } from 'zod';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';
import { ReceivedService } from '../purchasing/received.service.js';
import { TrackerService } from './tracker.service.js';
import { callbackBody, toAnswer } from './uae-provider.client.js';

const deliveryBody = z.object({ xml: z.base64() });

/** Where the UAE provider brings its answers. Only a signed message is believed. */
@Controller('provider-callbacks')
export class CallbackController {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly tracker: TrackerService,
    private readonly received: ReceivedService,
  ) {}

  private readSigned(request: RawBodyRequest<Request>, signature: string | undefined): string {
    const raw = request.rawBody?.toString() ?? '';
    if (!isSigned(this.config.PROVIDER_SECRET, raw, signature))
      throw new AppError(401, 'The signature is wrong or too old.');
    return raw;
  }

  /** An invoice from a supplier, brought by the provider. The tax number of the buyer says whose it is. */
  @Public()
  @HttpCode(200)
  @Post('ae/received')
  async deliver(@Req() request: RawBodyRequest<Request>, @Headers('x-signature') signature?: string) {
    this.readSigned(request, signature);
    const xml = Buffer.from(new Zod(deliveryBody).transform(request.body).xml, 'base64').toString();
    const company = await this.db
      .selectFrom('companies')
      .select('id')
      .where('country', '=', 'AE')
      .where('taxNumber', '=', this.received.read(xml).buyer?.taxNumber ?? '')
      .executeTakeFirst();
    if (!company) throw notFound('The buyer');
    return this.received.take({ companyId: company.id, country: 'AE', userId: null }, 'provider', xml);
  }

  @Public()
  @HttpCode(200)
  @Post('ae')
  async receive(@Req() request: RawBodyRequest<Request>, @Headers('x-signature') signature?: string) {
    const raw = this.readSigned(request, signature);
    const body = new Zod(callbackBody).transform(request.body);
    const document = await this.db
      .selectFrom('documents')
      .select('id')
      .where('uuid', '=', body.uuid)
      .where('format', '=', 'AE_PINT')
      .executeTakeFirst();
    if (!document) throw notFound('The document');
    return { changed: await this.tracker.answer(document.id, toAnswer(body, raw)) };
  }
}
