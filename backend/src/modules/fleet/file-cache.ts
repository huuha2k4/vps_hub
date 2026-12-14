import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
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

  get cleanupTarget() {
    if (this.redis && this.env.redisUrl) return createHash('sha256').update(this.env.redisUrl.replace(/\/$/, '')).digest('hex');
  }

  private key({ id, server_id, requested_by }: Scope, kind: 'input' | 'result' | 'upload' | 'upload-lock' | 'cancel' | 'progress') {
    return `vpshub:file:${this.env.namespace}:${requested_by}:${server_id}:${id}:${kind}`;
  }

  private async execute(command: (string | number)[]) {
    try {
      if (this.redis) return await this.redis.execute(command);
    } catch { /* File operations fail closed when ephemeral storage is unavailable. */ }
    throw apiError(503, 'FILE_CACHE_UNAVAILABLE', 'Kho dữ liệu tạm của File Manager chưa khả dụng.');
  }

  put(scope: Scope, kind: 'input' | 'result' | 'upload' | 'progress', data: Record<string, unknown>, ttl = kind === 'upload' ? 2700 : kind === 'input' ? 720 : 180) {
    return this.execute(['SET', this.key(scope, kind), JSON.stringify(data), 'EX', ttl]);
  }

  async get(scope: Scope, kind: 'input' | 'result' | 'upload' | 'progress'): Promise<Record<string, unknown> | null> {
    const value = await this.execute(['GET', this.key(scope, kind)]);
    return typeof value === 'string' ? JSON.parse(value) as Record<string, unknown> : null;
  }

  async lockUpload(scope: Scope) {
    return (await this.execute(['SET', this.key(scope, 'upload-lock'), '1', 'NX', 'EX', 35])) === 'OK';
  }

  private slots({ server_id, requested_by }: Scope) {
    return `vpshub:file:${this.env.namespace}:${requested_by}:${server_id}:upload-slots`;
  }

  async reserveUpload(scope: Scope, max: number, seconds: number) {
    const now = Math.floor(Date.now() / 1000);
    const script = "redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ARGV[1]); " +
      "if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[2]) then return 0 end; " +
      "redis.call('ZADD',KEYS[1],ARGV[3],ARGV[4]); redis.call('EXPIRE',KEYS[1],ARGV[5]); return 1";
    return (await this.execute(['EVAL', script, 1, this.slots(scope), now, max, now + seconds, scope.id, seconds])) === 1;
  }

  releaseUpload(scope: Scope) {
    return this.execute(['ZREM', this.slots(scope), scope.id]);
  }

  deleteUpload(scope: Scope) {
    return this.execute(['DEL', this.key(scope, 'upload')]);
  }

  async purgeServer(userId: string, serverId: string, namespace: string, deadline: AbortSignal) {
    if (!this.redis) throw new Error('Redis cleanup unavailable');
    const prefix = `vpshub:file:${namespace}:${userId}:${serverId}:`;
    const pattern = prefix.replace(/[\\*?\[\]]/g, '\\$&') + '*';
    let cursor = '0';
    do {
      const page = await this.redis.execute(['SCAN', cursor, 'MATCH', pattern, 'COUNT', 250], deadline);
      if (!Array.isArray(page) || !Array.isArray(page[1]) || !/^\d+$/.test(String(page[0]))) {
        throw new Error('Invalid Redis scan response');
      }
      cursor = String(page[0]);
      const keys = page[1].filter((key): key is string => typeof key === 'string' && key.startsWith(prefix));
      if (keys.length) await this.redis.pipeline(keys.map(key => ['DEL', key]), deadline);
    } while (cursor !== '0');
  }

  requestCancel(scope: Scope) {
    return this.execute(['SET', this.key(scope, 'cancel'), '1', 'EX', 960]);
  }

  async isCancellationRequested(scope: Scope) {
    return await this.execute(['GET', this.key(scope, 'cancel')]) === '1';
  }
}
