import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsIn, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CurrentUser, type Principal } from '../../common/decorators/auth';
import { apiError } from '../../common/filters/api-error';
import { Database } from '../../database/database.module';
import { Prisma } from '../../generated/prisma/client';
import { PageDto } from '../fleet/contracts';

const supplied = (_object: unknown, value: unknown) => value !== undefined;

export class AuditPageDto extends PageDto {
  @ValidateIf(supplied) @IsUUID()
  serverId?: string;

  @ValidateIf(supplied) @IsString() @MaxLength(100) @Matches(/^[A-Z0-9_]+$/)
  action?: string;

  @ValidateIf(supplied) @IsIn(['SUCCESS', 'FAILED', 'DENIED'])
  status?: string;

  @ValidateIf(supplied) @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)
  from?: string;

  @ValidateIf(supplied) @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)
  to?: string;
}

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly db: Database) {}

  @Get()
  async list(@CurrentUser() user: Principal, @Query() query: AuditPageDto) {
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && from > to) throw apiError(400, 'INVALID_AUDIT_RANGE', 'Khoảng thời gian không hợp lệ.');
    const where: Prisma.AuditLogWhereInput = {
      OR: [
        { server_id: null, userId: user.id },
        { servers: { is: { user_id: user.id } } },
        { server_id: null, details: { path: ['deletedServerOwnerId'], equals: user.id } },
      ],
      AND: query.serverId ? { OR: [
        { server_id: query.serverId },
        { server_id: null, details: { path: ['deletedServerId'], equals: query.serverId.toLowerCase() } },
      ] } : undefined,
      action: query.action, status: query.status, createdAt: { gte: from, lte: to },
    };
    const [rows, total] = await this.db.$transaction([
      this.db.auditLog.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit,
        select: { id: true, server_id: true, task_id: true, actor_type: true, action: true, resource_type: true,
          status: true, createdAt: true, servers: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      this.db.auditLog.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const items = rows.map(({ id, server_id, task_id, actor_type, action, resource_type, status, createdAt, servers }) => ({
      id, serverId: server_id, taskId: task_id, actorType: actor_type, action, resourceType: resource_type,
      status, createdAt, serverName: servers?.name ?? null,
    }));
    return { items, page: query.page, limit: query.limit, total };
  }
}
