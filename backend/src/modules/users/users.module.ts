import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { RefreshCookie } from '../auth/refresh-cookie';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({ imports: [AuditModule], controllers: [UsersController], providers: [UsersService, RefreshCookie],
  exports: [UsersService, RefreshCookie] })
export class UsersModule {}
