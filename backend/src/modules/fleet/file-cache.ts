import { Inject, Injectable } from '@nestjs/common';
import { apiError } from '../../common/filters/api-error';
import { RedisRest } from '../../common/utils/redis-rest';
import { ENV, type Env } from '../../config/env';

type Scope = { id: string; server_id: string; requested_by: string };

@Injectable()
export class FileCache {
  private readonly redis?: RedisRest;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.redisUrl && env.redisToken) this.redis = new RedisRest(env.redisUrl, env.redisToken);
  }

  private key({ id, server_id, requested_by }: Scope, kind: 'input' | 'result') {
    return `vpshub:file:${this.env.namespace}:${requested_by}:${server_id}:${id}:${kind}`;
  }

  private async execute(command: (string | number)[]) {
    try {
      if (this.redis) return await this.redis.execute(command);
    } catch { /* File operations fail closed when ephemeral storage is unavailable. */ }
    throw apiError(503, 'FILE_CACHE_UNAVAILABLE', 'Kho dữ liệu tạm của File Manager chưa khả dụng.');
  }

  put(scope: Scope, kind: 'input' | 'result', data: Record<string, unknown>) {
    return this.execute(['SET', this.key(scope, kind), JSON.stringify(data), 'EX', kind === 'input' ? 720 : 180]);
  }

  async get(scope: Scope, kind: 'input' | 'result'): Promise<Record<string, unknown> | null> {
    const value = await this.execute(['GET', this.key(scope, kind)]);
    return typeof value === 'string' ? JSON.parse(value) as Record<string, unknown> : null;
  }
}
