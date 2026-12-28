import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@gulf/contracts';
import type { Country } from '@gulf/core';
import type { Request } from 'express';

/** Who is asking. Every query uses the companyId from here, never one from the request. */
export interface Session {
  userId: string;
  companyId: string;
  companyName: string;
  /** Set for a person who works in one branch only. They see nothing of the others. */
  branchId: string | null;
  country: Country;
  role: Role;
  email: string;
  fullName: string;
  /** A company for trying things. Nothing in it counts. */
  isTest: boolean;
  /** Set when a program asks, with an API key. */
  apiKeyId?: string;
}
export type AppRequest = Request & { session?: Session };

export const CurrentSession = createParamDecorator((_: unknown, context: ExecutionContext) => {
  return context.switchToHttp().getRequest<AppRequest>().session;
});
export const PUBLIC = 'public';
export const ROLES = 'roles';
export const BRANCH_PEOPLE = 'branch-people';
export const PEOPLE_ONLY = 'people-only';
/** No login needed. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Without this, everyone can read, and owners and accountants can change things. */
export const Roles = (...allowed: Role[]) => SetMetadata(ROLES, allowed);
/**
 * Also open to people who work in one branch. Without this they are refused, so a new
 * route can never show them the whole company by mistake. The route must look at branchId.
 */
export const BranchPeople = () => SetMetadata(BRANCH_PEOPLE, true);
/** Not open to programs with an API key: a decision that a person must make, or access for others. */
export const PeopleOnly = () => SetMetadata(PEOPLE_ONLY, true);
