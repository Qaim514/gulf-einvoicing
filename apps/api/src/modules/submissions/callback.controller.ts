import { Controller, Headers, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import { isSigned } from '@gulf/core';
import type { Request } from 'express';
import { AppError, notFound } from '../../common/errors.js';
import { Public } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';
import { TrackerService } from './tracker.service.js';
import { callbackBody, toAnswer } from './uae-provider.client.js';

/** Where the UAE provider brings its answers. Only a signed message is believed. */
@Controller('provider-callbacks')
export class CallbackController {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly tracker: TrackerService,
  ) {}

  @Public()
  @HttpCode(200)
  @Post('ae')
  async receive(@Req() request: RawBodyRequest<Request>, @Headers('x-signature') signature?: string) {
    const raw = request.rawBody?.toString() ?? '';
    if (!isSigned(this.config.PROVIDER_SECRET, raw, signature))
      throw new AppError(401, 'The signature is wrong or too old.');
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
