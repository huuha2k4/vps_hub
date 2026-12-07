import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { Database } from '../../database/database.module';

type AuditAction = 'REGISTER' | 'LOGIN_SUCCESS' | 'LOGIN_FAILED' | 'LOGOUT' | 'LOGOUT_ALL'
  | 'PASSWORD_CHANGED' | 'PROFILE_UPDATED' | 'SESSION_REVOKED' | 'ADMIN_BOOTSTRAP';

@Injectable()
export class AuditService {
  constructor(private readonly db: Database) {}

  async record(action: AuditAction, userId: string | null, tx: Prisma.TransactionClient = this.db) {
    await tx.auditLog.create({ data: { action, userId, status: action === 'LOGIN_FAILED' ? 'FAILED' : 'SUCCESS' } });
  }
}
