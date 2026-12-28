import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@gulf/contracts';
import { AppError } from '../../common/errors.js';
import { type AppRequest, BRANCH_PEOPLE, PUBLIC, ROLES } from '../../common/session.js';
import { AuthService, SESSION_COOKIE } from './auth.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const request = context.switchToHttp().getRequest<AppRequest>();
    const session = await this.auth.readSession(request.cookies?.[SESSION_COOKIE]);
    if (!session) throw new AppError(401, 'Log in first.');
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    const allowed =
      this.reflector.getAllAndOverride<Role[]>(ROLES, targets) ??
      (isRead ? ['owner', 'accountant', 'viewer'] : ['owner', 'accountant']);
    if (!allowed.includes(session.role)) throw new AppError(403, 'Your role does not allow this.');
    if (session.branchId && !this.reflector.getAllAndOverride<boolean>(BRANCH_PEOPLE, targets))
      throw new AppError(403, 'This is only for people who work with every branch.');
    request.session = session;
    return true;
  }
}
