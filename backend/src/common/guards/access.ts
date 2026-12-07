import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { Database } from '../../database/database.module';
import { PUBLIC, ROLES, type AuthRequest, type Role } from '../decorators/auth';
import { apiError } from '../filters/api-error';

export const deniedAccess = () => apiError(401, 'INVALID_ACCESS_TOKEN', 'Phiên xác thực không hợp lệ hoặc đã hết hạn.');

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly jwt: JwtService, private readonly db: Database) {}

  async canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride(PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const token = /^Bearer ([\w.-]+)$/i.exec(request.get('authorization') ?? '')?.[1];
    if (!token) throw apiError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập.');
    let claims: { sub: string; sid: string };
    try {
      claims = await this.jwt.verifyAsync(token);
    } catch {
      throw deniedAccess();
    }
    if (!isUUID(claims.sub) || !isUUID(claims.sid)) throw deniedAccess();
    const session = await this.db.refreshToken.findFirst({
      where: { id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { user: { select: { role: true, status: true } } },
    });
    if (session?.user.status !== 'ACTIVE' || !['ADMIN', 'USER'].includes(session.user.role)) throw deniedAccess();
    request.principal = { id: claims.sub, sessionId: claims.sid, role: session.user.role as Role };
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [context.getHandler(), context.getClass()]);
    if (!roles?.length) return true;
    const role = context.switchToHttp().getRequest<AuthRequest>().principal?.role;
    if (!role || !roles.includes(role)) throw apiError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    return true;
  }
}
