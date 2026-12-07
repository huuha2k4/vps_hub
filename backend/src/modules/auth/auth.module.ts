import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ENV, type Env } from '../../config/env';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [
    UsersModule, AuditModule,
    JwtModule.registerAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        secret: env.jwtSecret,
        signOptions: { algorithm: 'HS256', expiresIn: env.accessSeconds, issuer: 'hacore-vps', audience: 'hacore-api' },
        verifyOptions: { algorithms: ['HS256'], issuer: 'hacore-vps', audience: 'hacore-api' },
      }),
    }),
  ],
  controllers: [AuthController], providers: [AuthService], exports: [JwtModule],
})
export class AuthModule {}
