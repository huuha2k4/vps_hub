import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export type Role = 'ADMIN' | 'USER';
export type Principal = { id: string; role: Role; sessionId: string };
export type AuthRequest = Request & { principal?: Principal; clientIp?: string };

export const PUBLIC = Symbol('PUBLIC');
export const ROLES = Symbol('ROLES');
export const COOKIE_MUTATION = Symbol('COOKIE_MUTATION');
export const RATE_LIMIT = Symbol('RATE_LIMIT');
export const Public = () => SetMetadata(PUBLIC, true);
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);
export const CookieMutation = () => SetMetadata(COOKIE_MUTATION, true);
export const RateLimit = (policy: 'register' | 'login' | 'refresh' | 'logout' | 'password' | 'agent-register' | 'file-task') =>
  SetMetadata(RATE_LIMIT, policy);
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthRequest>().principal);
