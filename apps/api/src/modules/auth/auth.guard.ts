import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@gulf/contracts';
import { AppError } from '../../common/errors.js';
import { requestContext } from '../../common/request-context.js';
import { type AppRequest, BRANCH_PEOPLE, PEOPLE_ONLY, PUBLIC, ROLES } from '../../common/session.js';
import { ApiKeysService } from '../developer/api-keys.service.js';
import { AuthService, SESSION_COOKIE } from './auth.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly keys: ApiKeysService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const request = context.switchToHttp().getRequest<AppRequest>();
    const key = /^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1];
    const session = key
      ? await this.keys.readSession(key)
      : await this.auth.readSession(request.cookies?.[SESSION_COOKIE]);
    if (!session) throw new AppError(401, key ? 'This API key is wrong or was removed.' : 'Log in first.');
    if (session.apiKeyId) {
      if (this.reflector.getAllAndOverride<boolean>(PEOPLE_ONLY, targets))
        throw new AppError(403, 'A person has to do this. An API key cannot.');
      requestContext.getStore()!.apiKeyId = session.apiKeyId;
    }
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
