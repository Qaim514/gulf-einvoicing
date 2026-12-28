import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { linkInput } from '@gulf/contracts';
import type { z } from 'zod';
import { CurrentSession, PeopleOnly, Roles, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { LinksService } from './links.service.js';

@Controller('links')
export class LinksController {
  constructor(private readonly links: LinksService) {}

  @Get()
  list(@CurrentSession() session: Session) {
    return this.links.list(session);
  }
  @PeopleOnly()
  @Roles('owner')
  @Post()
  create(@CurrentSession() session: Session, @Body(new Zod(linkInput)) input: z.output<typeof linkInput>) {
    return this.links.create(session, input);
  }
  @PeopleOnly()
  @Roles('owner')
  @Delete(':id')
  remove(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.remove(session, id);
  }
  @Get(':id/items')
  items(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.items(session, id);
  }
  /** Also open to an API key, so a timer can call it. */
  @HttpCode(200)
  @Post(':id/run')
  run(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.run(session, id);
  }
}
