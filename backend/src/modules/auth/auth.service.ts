import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Prisma, User } from '../../generated/prisma/client';
import { ENV, type Env } from '../../config/env';
import { Database } from '../../database/database.module';
import type { Principal } from '../../common/decorators/auth';
import { apiError } from '../../common/filters/api-error';
import { hashToken, newRefreshToken, verifyPassword } from '../../common/utils/credentials';
import { AuditService } from '../audit/audit.service';
import { account, UsersService } from '../users/users.service';
import type { LoginDto, RegisterDto } from './auth.dto';

type Device = { userAgent: string | null; ipAddress: string | null };
const invalidRefresh = () => apiError(401, 'INVALID_REFRESH_TOKEN', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
const invalidCredentials = () => apiError(401, 'INVALID_CREDENTIALS', 'Thông tin đăng nhập không hợp lệ.');

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Database, private readonly users: UsersService, private readonly audit: AuditService,
    private readonly jwt: JwtService, @Inject(ENV) private readonly env: Env,
  ) {}

  register(dto: RegisterDto) {
    if (!this.env.registration) throw apiError(403, 'REGISTRATION_DISABLED', 'Đăng ký tài khoản đang tạm đóng.');
    return this.users.create(dto, 'USER');
  }

  async login(dto: LoginDto, device: Device) {
    const users = await this.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM ${this.db.usersTable} WHERE
      CASE WHEN ${dto.identifier} LIKE '%@%' THEN lower(email) = ${dto.identifier}
        ELSE lower(username) = ${dto.identifier} END LIMIT 2`;
    const user = users.length === 1 ? await this.db.user.findUnique({ where: { id: users[0].id } }) : null;
    const verified = await verifyPassword(dto.password, user?.passwordHash);
    if (user?.status !== 'ACTIVE' || !verified) {
      await this.audit.record('LOGIN_FAILED', user?.id ?? null);
      throw invalidCredentials();
    }
    const result = await this.db.$transaction(async (tx) => {
      const current = await this.db.lockUser(tx, user.id);
      if (current?.status !== 'ACTIVE' || current.passwordHash !== user.passwordHash) {
        await this.audit.record('LOGIN_FAILED', user.id, tx);
        return null;
      }
      const updated = await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      const result = await this.issue(tx, updated, device);
      await this.audit.record('LOGIN_SUCCESS', user.id, tx);
      return result;
    });
    if (!result) throw invalidCredentials();
    return result;
  }

  async refresh(token?: string) {
    const session = await this.findByToken(token);
    if (!session) throw invalidRefresh();
    return this.db.$transaction(async (tx) => {
      const user = await this.db.lockUser(tx, session.userId);
      if (user?.status !== 'ACTIVE') throw invalidRefresh();
      const now = new Date();
      const revoked = await tx.refreshToken.updateMany({
        where: { id: session.id, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now },
      });
      if (revoked.count !== 1) throw invalidRefresh();
      return this.issue(tx, user, { userAgent: session.userAgent, ipAddress: session.ipAddress });
    });
  }

  async logout(token?: string) {
    const session = await this.findByToken(token);
    if (session) {
      await this.db.$transaction(async (tx) => {
        if (!await this.db.lockUser(tx, session.userId)) return;
        const revoked = await tx.refreshToken.updateMany({
          where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date() },
        });
        if (revoked.count) await this.audit.record('LOGOUT', session.userId, tx);
      });
    }
    return { ok: true };
  }

  async logoutAll(user: Principal) {
    await this.db.$transaction(async (tx) => {
      if (!await this.db.lockUser(tx, user.id)) return;
      await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record('LOGOUT_ALL', user.id, tx);
    });
    return { ok: true };
  }

  async sessions(user: Principal) {
    const sessions = await this.db.refreshToken.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, ipAddress: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map((session) => ({ ...session, current: session.id === user.sessionId }));
  }

  async revokeSession(user: Principal, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.db.lockUser(tx, user.id);
      const result = await tx.refreshToken.updateMany({
        where: { id, userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (!result.count) throw apiError(404, 'SESSION_NOT_FOUND', 'Không tìm thấy phiên đăng nhập.');
      await this.audit.record('SESSION_REVOKED', user.id, tx);
    });
    return { ok: true };
  }

  private findByToken(token?: string) {
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{64}$/.test(token)) return null;
    return this.db.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
  }

  private async issue(tx: Prisma.TransactionClient, user: User, device: Device) {
    const refreshToken = newRefreshToken();
    const session = await tx.refreshToken.create({
      data: {
        userId: user.id, tokenHash: hashToken(refreshToken), ...device,
        expiresAt: new Date(Date.now() + this.env.refreshDays * 86_400_000),
      },
    });
    const accessToken = await this.jwt.signAsync({ sub: user.id, sid: session.id, role: user.role });
    return {
      refreshToken,
      body: { accessToken, tokenType: 'Bearer', expiresIn: this.env.accessSeconds, user: account(user) },
    };
  }
}
