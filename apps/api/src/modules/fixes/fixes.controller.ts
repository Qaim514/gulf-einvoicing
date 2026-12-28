import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { BranchPeople, CurrentSession, PeopleOnly, type Session } from '../../common/session.js';
import { FixesService } from './fixes.service.js';

@BranchPeople()
@Controller()
export class FixesController {
  constructor(private readonly fixes: FixesService) {}

  @Get('invoices/:id/fixes')
  list(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.fixes.list(session, id);
  }

  @HttpCode(200)
  @Post('invoices/:id/fixes')
  suggest(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.fixes.suggest(session, id);
  }

  @PeopleOnly()
  @HttpCode(200)
  @Post('fixes/:id/approve')
  approve(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.fixes.approve(session, id);
  }

  @HttpCode(200)
  @Post('fixes/:id/dismiss')
  dismiss(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.fixes.dismiss(session, id);
  }
}
