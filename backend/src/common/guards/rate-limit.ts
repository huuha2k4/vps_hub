import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHmac } from 'node:crypto';
import type { Response } from 'express';
import { ENV, type Env } from '../../config/env';
import { RATE_LIMIT, type AuthRequest } from '../decorators/auth';
import { apiError } from '../filters/api-error';
import { normalizeIdentity } from '../utils/credentials';
import { RedisRest } from '../utils/redis-rest';

type Policy = 'register' | 'login' | 'refresh' | 'logout' | 'password' | 'agent-register' | 'file-task';
const policies = {
  register: [10, 600], login: [60, 900], refresh: [120, 60], logout: [120, 60], password: [15, 900],
  'agent-register': [30, 60],
  'file-task': [45, 60],
} as const;

// Return the TTL for any exhausted key. Charge all keys in the same atomic operation.
const rateScript = `
local retry = 0
for i, key in ipairs(KEYS) do
  local uses = redis.call('INCR', key)
  if uses == 1 then redis.call('EXPIRE', key, ARGV[1]) end
  if uses > tonumber(ARGV[i + 1]) then retry = math.max(retry, 1, redis.call('TTL', key)) end
end
return retry
`;

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly local = new Map<string, { count: number; ends: number }>();
  private readonly redis?: RedisRest;

  constructor(private readonly reflector: Reflector, @Inject(ENV) private readonly env: Env) {
    if (env.redisUrl && env.redisToken) this.redis = new RedisRest(env.redisUrl, env.redisToken);
  }

  private key(policy: Policy, type: string, value: string) {
    const digest = createHmac('sha256', this.env.jwtSecret).update(value).digest('hex');
    return `${this.env.namespace}:${policy}:${type}:${digest}`;
  }

  async canActivate(context: ExecutionContext) {
    const policy = this.reflector.get<Policy | undefined>(RATE_LIMIT, context.getHandler());
    if (!policy) return true;
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const [ipLimit, seconds] = policies[policy];
    const keys = [this.key(policy, 'ip', request.clientIp ?? 'unknown')];
    const limits: number[] = [ipLimit];
    if (policy === 'login' && typeof request.body?.identifier === 'string') {
      keys.push(this.key(policy, 'identity', normalizeIdentity(request.body.identifier).slice(0, 254)));
      limits.push(10);
    }
    const retry = await this.consume(keys, limits, seconds);
    if (retry > 0) {
      context.switchToHttp().getResponse<Response>().setHeader('Retry-After', Math.ceil(retry));
      throw apiError(429, 'RATE_LIMITED', 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.');
    }
    return true;
  }

  private async consume(keys: string[], limits: number[], seconds: number): Promise<number> {
    if (this.redis) {
      try {
        const value = await this.redis.execute(['EVAL', rateScript, keys.length, ...keys, seconds, ...limits]);
        if (typeof value !== 'number') throw new Error();
        return value;
      } catch {
        throw apiError(503, 'RATE_LIMIT_UNAVAILABLE', 'Dịch vụ xác thực tạm thời gián đoạn.');
      }
    }
    const now = Date.now();
    if (this.local.size > 1000) {
      for (const [key, record] of this.local) if (record.ends <= now) this.local.delete(key);
    }
    let retry = 0;
    keys.forEach((key, index) => {
      const previous = this.local.get(key);
      if (!previous && this.local.size >= 10000) {
        retry = seconds;
        return;
      }
      const record = previous && previous.ends > now ? previous : { count: 0, ends: now + seconds * 1000 };
      record.count++;
      this.local.set(key, record);
      if (record.count > limits[index]) retry = Math.max(retry, (record.ends - now) / 1000);
    });
    return retry;
  }
}
