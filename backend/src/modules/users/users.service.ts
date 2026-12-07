import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '../../generated/prisma/client';
import { Database } from '../../database/database.module';
import { apiError } from '../../common/filters/api-error';
import { hashPassword, verifyPassword } from '../../common/utils/credentials';
import { AuditService } from '../audit/audit.service';
import type { PasswordDto, ProfileDto, RegisterDto } from '../auth/auth.dto';
import type { AccountResponse } from '../auth/auth.response';
import type { Role } from '../../common/decorators/auth';

export function account(user: User): AccountResponse {
  const { id, username, email, fullName, avatar_url, role, lastLoginAt, createdAt } = user;
  return { id, username, email, fullName: fullName ?? username, avatarUrl: avatar_url ?? null, role, lastLoginAt, createdAt };
}

export function confirmPassword(password: string, confirmation: string) {
  if (password !== confirmation) throw apiError(400, 'PASSWORD_MISMATCH', 'Xác nhận mật khẩu không khớp.');
}

const conflict = () => apiError(409, 'ACCOUNT_EXISTS', 'Email hoặc username đã được sử dụng.');

@Injectable()
export class UsersService {
  constructor(private readonly db: Database, private readonly audit: AuditService) {}

  async create(dto: RegisterDto, role: Role) {
    confirmPassword(dto.password, dto.confirmPassword);
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.db.$transaction(async (tx) => {
        // Ordered locks protect case-insensitive checks among all application writers.
        for (const key of [`email:${dto.email}`, `username:${dto.username}`].sort()) {
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        }
        const duplicate = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM ${this.db.usersTable}
          WHERE lower(email) = ${dto.email} OR lower(username) = ${dto.username}
          LIMIT 1`;
        if (duplicate.length) throw conflict();
        const user = await tx.user.create({
          data: { username: dto.username, email: dto.email, fullName: dto.fullName, passwordHash, role },
        });
        await this.audit.record(role === 'USER' ? 'REGISTER' : 'ADMIN_BOOTSTRAP', user.id, tx);
        return account(user);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict();
      throw error;
    }
  }

  async me(id: string) {
    const user = await this.db.user.findUnique({ where: { id } });
    if (user?.status !== 'ACTIVE') throw apiError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập.');
    return account(user);
  }

  async update(id: string, dto: ProfileDto) {
    if (dto.fullName === undefined && dto.avatarUrl === undefined) {
      throw apiError(400, 'EMPTY_PROFILE_UPDATE', 'Vui lòng cung cấp thông tin cần cập nhật.');
    }
    return this.db.$transaction(async (tx) => {
      const user = await this.db.lockUser(tx, id);
      if (user?.status !== 'ACTIVE') throw apiError(401, 'UNAUTHORIZED', 'Vui lòng đăng nhập.');
      const data: Prisma.UserUpdateInput = {};
      if (dto.fullName !== undefined) data.fullName = dto.fullName;
      if (dto.avatarUrl !== undefined) data.avatar_url = dto.avatarUrl;
      const updated = await tx.user.update({ where: { id }, data });
      await this.audit.record('PROFILE_UPDATED', id, tx);
      return account(updated);
    });
  }

  async changePassword(id: string, dto: PasswordDto) {
    confirmPassword(dto.newPassword, dto.confirmPassword);
    const user = await this.db.user.findUnique({ where: { id } });
    if (user?.status !== 'ACTIVE' || !await verifyPassword(dto.currentPassword, user.passwordHash)) {
      throw apiError(400, 'INVALID_CURRENT_PASSWORD', 'Mật khẩu hiện tại không chính xác.');
    }
    const passwordHash = await hashPassword(dto.newPassword);
    await this.db.$transaction(async (tx) => {
      const current = await this.db.lockUser(tx, id);
      if (current?.status !== 'ACTIVE' || current.passwordHash !== user.passwordHash) {
        throw apiError(409, 'ACCOUNT_CHANGED', 'Tài khoản đã thay đổi. Vui lòng đăng nhập lại.');
      }
      await tx.user.update({ where: { id }, data: { passwordHash } });
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record('PASSWORD_CHANGED', id, tx);
    });
    return { ok: true };
  }
}
