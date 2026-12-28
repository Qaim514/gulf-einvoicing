import { Controller, Get, Query } from '@nestjs/common';
import { pageQuery } from '@gulf/contracts';
import type { z } from 'zod';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { ReportsService } from './reports.service.js';

@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @BranchPeople()
  @Get('reports/attention')
  attention(@CurrentSession() session: Session) {
    return this.reports.attention(session);
  }
  @BranchPeople()
  @Get('reports/dashboard')
  dashboard(@CurrentSession() session: Session) {
    return this.reports.dashboard(session);
  }
  @Get('audit')
  audit(@CurrentSession() session: Session, @Query(new Zod(pageQuery)) query: z.output<typeof pageQuery>) {
    return this.reports.auditLog(session, query.page);
  }
}
