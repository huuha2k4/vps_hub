import 'reflect-metadata';
import { ConsoleLogger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfigModule } from '../src/config/config.module';
import { DatabaseModule } from '../src/database/database.module';
import { RegisterDto } from '../src/modules/auth/auth.dto';
import { UsersModule } from '../src/modules/users/users.module';
import { UsersService } from '../src/modules/users/users.service';

@Module({ imports: [ConfigModule, DatabaseModule, UsersModule] })
class AdminModule {}

async function main() {
  const { ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_FULL_NAME, ADMIN_PASSWORD, ADMIN_CONFIRM_PASSWORD } = process.env;
  const dto = plainToInstance(RegisterDto, {
    username: ADMIN_USERNAME, email: ADMIN_EMAIL, fullName: ADMIN_FULL_NAME,
    password: ADMIN_PASSWORD, confirmPassword: ADMIN_CONFIRM_PASSWORD,
  });
  delete process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_CONFIRM_PASSWORD;
  if ((await validate(dto)).length || dto.password !== dto.confirmPassword) {
    throw new Error('Invalid administrator input');
  }
  const context = await NestFactory.createApplicationContext(AdminModule, {
    logger: new ConsoleLogger({ logLevels: [] }), abortOnError: false,
  });
  try {
    const admin = await context.get(UsersService).create(dto, 'ADMIN');
    console.info(`ADMIN created (id: ${admin.id})`);
  } finally {
    await context.close();
  }
}

void main().catch(() => {
  console.error('ADMIN creation failed. Check configuration, input and account uniqueness.');
  process.exitCode = 1;
});
