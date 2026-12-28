import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { companyInput, sandboxUnitInput } from '@gulf/contracts';
import type { z } from 'zod';
import { CurrentSession, Roles, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Database } from '../../database/database.js';
import { OnboardingService } from '../units/onboarding.service.js';
import { UnitsService } from '../units/units.service.js';
import { CompaniesService } from './companies.service.js';

@Controller()
export class CompaniesController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly units: UnitsService,
    private readonly onboarding: OnboardingService,
    private readonly db: Database,
  ) {}

  @Get('company')
  get(@CurrentSession() session: Session) {
    return this.companies.get(session);
  }

  @Roles('owner')
  @Put('company')
  update(
    @CurrentSession() session: Session,
    @Body(new Zod(companyInput)) input: z.output<typeof companyInput>,
  ) {
    return this.companies.update(session, input);
  }

  @Get('units')
  listUnits(@CurrentSession() session: Session) {
    return this.units.list(this.db, session.companyId);
  }

  @Roles('owner')
  @Post('units/sandbox')
  connectSandbox(
    @CurrentSession() session: Session,
    @Body(new Zod(sandboxUnitInput)) input: z.output<typeof sandboxUnitInput>,
  ) {
    return this.onboarding.addSandboxUnit(session, input);
  }
}
