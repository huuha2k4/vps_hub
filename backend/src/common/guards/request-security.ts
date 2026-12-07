import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { COOKIE_MUTATION, type AuthRequest } from '../decorators/auth';
import { ENV, type Env } from '../../config/env';
import { apiError } from '../filters/api-error';

@Injectable()
export class RequestSecurityGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, @Inject(ENV) private readonly env: Env) {}

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    const origin = request.get('origin');
    if ((origin && !this.env.origins.includes(origin)) ||
      (this.reflector.get(COOKIE_MUTATION, context.getHandler()) && request.get('x-csrf-protection') !== '1')) {
      throw apiError(403, 'CSRF_REJECTED', 'Yêu cầu không vượt qua kiểm tra nguồn truy cập.');
    }
    return true;
  }
}
