import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@gulf/contracts';
import { AppError } from '../../common/errors.js';
import { type AppRequest, PUBLIC, ROLES } from '../../common/session.js';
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
    request.session = session;
    return true;
  }
}
