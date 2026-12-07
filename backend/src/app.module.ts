import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { RequestSecurityGuard } from './common/guards/request-security';
import { JwtAuthGuard, RolesGuard } from './common/guards/access';
import { RateLimitGuard } from './common/guards/rate-limit';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { HealthModule } from './modules/health/health.module';
import { FleetModule } from './modules/fleet/fleet.module';

@Module({
  imports: [ConfigModule, DatabaseModule, AuthModule, UsersModule, HealthModule, FleetModule],
  providers: [
    { provide: APP_GUARD, useClass: RequestSecurityGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
