import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { branchInput, companyInput, newBranchInput, sandboxUnitInput } from '@gulf/contracts';
import type { z } from 'zod';
import { BranchPeople, CurrentSession, Roles, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Database } from '../../database/database.js';
import { OnboardingService } from '../units/onboarding.service.js';
import { UnitsService } from '../units/units.service.js';
import { BranchesService } from './branches.service.js';
import { CompaniesService } from './companies.service.js';

@Controller()
export class CompaniesController {
  constructor(
    private readonly companies: CompaniesService,
    private readonly branches: BranchesService,
    private readonly units: UnitsService,
    private readonly onboarding: OnboardingService,
    private readonly db: Database,
  ) {}

  @BranchPeople()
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

  @BranchPeople()
  @Get('branches')
  listBranches(@CurrentSession() session: Session) {
    return this.branches.list(session);
  }

  @Roles('owner')
  @Post('branches')
  addBranch(
    @CurrentSession() session: Session,
    @Body(new Zod(newBranchInput)) input: z.output<typeof newBranchInput>,
  ) {
    return this.branches.create(session, input);
  }

  @Roles('owner')
  @Put('branches/:id')
  changeBranch(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(branchInput)) input: z.output<typeof branchInput>,
  ) {
    return this.branches.update(session, id, input);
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
