import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Res } from '@nestjs/common';
import { loginInput, newCompanyInput, registerInput, userChange, userInput } from '@gulf/contracts';
import type { Response } from 'express';
import type { z } from 'zod';
import {
  BranchPeople,
  CurrentSession,
  PeopleOnly,
  Public,
  Roles,
  type Session,
} from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { Config } from '../../config/config.js';
import { AuthService, SESSION_COOKIE, SESSION_HOURS } from './auth.service.js';

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: Config,
  ) {}

  private start(response: Response, token: string): { ok: true } {
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.NODE_ENV === 'production',
      maxAge: SESSION_HOURS * 3_600_000,
    });
    return { ok: true };
  }

  @Public()
  @Post('auth/register')
  async register(
    @Body(new Zod(registerInput)) input: z.output<typeof registerInput>,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.start(response, await this.auth.register(input));
  }

  @Public()
  @HttpCode(200)
  @Post('auth/login')
  async login(
    @Body(new Zod(loginInput)) input: z.output<typeof loginInput>,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.start(response, await this.auth.login(input.email, input.password));
  }

  @Public()
  @HttpCode(200)
  @Post('auth/logout')
  logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(SESSION_COOKIE);
    return { ok: true };
  }

  @BranchPeople()
  @Get('auth/me')
  me(@CurrentSession() session: Session) {
    return session;
  }

  @BranchPeople()
  @Get('companies')
  companies(@CurrentSession() session: Session) {
    return this.auth.listCompanies(session.userId);
  }

  @PeopleOnly()
  @HttpCode(200)
  @Post('test-company')
  async testCompany(@CurrentSession() session: Session, @Res({ passthrough: true }) response: Response) {
    return this.start(response, await this.auth.openTestCompany(session));
  }

  /** Any person can start a company of their own, whatever their role is in this one. */
  @PeopleOnly()
  @BranchPeople()
  @Roles('owner', 'accountant', 'viewer')
  @Post('companies')
  async addCompany(
    @CurrentSession() session: Session,
    @Body(new Zod(newCompanyInput)) input: z.output<typeof newCompanyInput>,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.start(response, await this.auth.addCompany(session, input));
  }

  @PeopleOnly()
  @BranchPeople()
  @Roles('owner', 'accountant', 'viewer')
  @HttpCode(200)
  @Post('companies/:id/open')
  async openCompany(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.start(response, await this.auth.openCompany(session, id));
  }

  @Get('users')
  users(@CurrentSession() session: Session) {
    return this.auth.listUsers(session);
  }

  @Roles('owner')
  @Post('users')
  addUser(@CurrentSession() session: Session, @Body(new Zod(userInput)) input: z.output<typeof userInput>) {
    return this.auth.addUser(session, input);
  }

  @Roles('owner')
  @Patch('users/:id')
  changeUser(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Zod(userChange)) change: z.output<typeof userChange>,
  ) {
    return this.auth.changeUser(session, id, change);
  }
}
