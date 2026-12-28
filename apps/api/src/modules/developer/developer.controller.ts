import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { apiKeyInput, webhookInput } from '@gulf/contracts';
import type { z } from 'zod';
import { CurrentSession, PeopleOnly, Roles, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { ApiKeysService } from './api-keys.service.js';
import { WebhooksService } from './webhooks.service.js';

/** Keys and webhooks give access to the whole company, so an owner has to make them. */
@PeopleOnly()
@Roles('owner')
@Controller()
export class DeveloperController {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly webhooks: WebhooksService,
  ) {}

  @Get('api-keys')
  listKeys(@CurrentSession() session: Session) {
    return this.keys.list(session);
  }
  @Post('api-keys')
  createKey(
    @CurrentSession() session: Session,
    @Body(new Zod(apiKeyInput)) input: z.output<typeof apiKeyInput>,
  ) {
    return this.keys.create(session, input);
  }
  @Delete('api-keys/:id')
  revokeKey(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.keys.revoke(session, id);
  }

  @Get('webhooks')
  listWebhooks(@CurrentSession() session: Session) {
    return this.webhooks.list(session);
  }
  @Post('webhooks')
  createWebhook(
    @CurrentSession() session: Session,
    @Body(new Zod(webhookInput)) input: z.output<typeof webhookInput>,
  ) {
    return this.webhooks.create(session, input);
  }
  @Delete('webhooks/:id')
  removeWebhook(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.remove(session, id);
  }
  @Get('webhooks/:id/messages')
  messages(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.messages(session, id);
  }
  @HttpCode(200)
  @Post('webhooks/:id/test')
  sendTest(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.sendTest(session, id);
  }
  @HttpCode(200)
  @Post('webhook-messages/:id/send-again')
  sendAgain(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.sendAgain(session, id);
  }
}
