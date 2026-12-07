import { Controller, Get, Module } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth';
import { apiError } from '../../common/filters/api-error';
import { Database } from '../../database/database.module';
import { ApiData } from '../auth/auth.response';

class HealthResponse {
  @ApiProperty({ example: 'ok' }) status!: string;
}

@ApiTags('System')
@Controller('health')
class HealthController {
  constructor(private readonly db: Database) {}

  @Public()
  @Get()
  @ApiData(HealthResponse, 200, false, [503])
  async check() {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { status: 'ok' };
    } catch {
      throw apiError(503, 'DATABASE_UNAVAILABLE', 'Database tạm thời gián đoạn.');
    }
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
