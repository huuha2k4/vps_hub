import { Global, Inject, Module, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client';
import { ENV, type Env } from '../config/env';

@Injectable()
export class Database extends PrismaClient implements OnModuleDestroy {
  readonly usersTable: Prisma.Sql;

  constructor(@Inject(ENV) env: Env) {
    super({
      log: process.env.NODE_ENV === 'test' ? [{ emit: 'event', level: 'query' }] : undefined,
      adapter: new PrismaPg({
        connectionString: env.databaseUrl,
        max: env.databasePoolMax,
        connectionTimeoutMillis: 5000,
      }, { schema: env.databaseSchema }),
    });
    this.usersTable = Prisma.raw(`"${env.databaseSchema}"."users"`);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /** Serialize changes to sessions and credentials belonging to the same user. */
  async lockUser(tx: Prisma.TransactionClient, userId: string) {
    await tx.$queryRaw`SELECT id FROM ${this.usersTable} WHERE id = ${userId}::uuid FOR UPDATE`;
    return tx.user.findUnique({ where: { id: userId } });
  }
}

@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
