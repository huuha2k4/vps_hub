import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ENV, type Env } from '../../config/env';
import { RedisRest, RedisUnavailable } from '../../common/utils/redis-rest';

export type AgentIdentity = {
  id: string; server_id: string; poll_interval: number; last_seen_at: Date | null; version: string;
};
export type ConnectionStatus = 'ONLINE' | 'OFFLINE' | 'PENDING' | 'DISABLED' | 'UNKNOWN';

const tick = `
local fields = redis.call('HMGET', KEYS[1], 'revoked', 'auth', 'authUntil', 'pending', 'activeUntil', 'nextDbAt')
if fields[1] == '1' then return {'REVOKED'} end
local now = tonumber(ARGV[1])
local pending = fields[4] or ''
if not fields[2] or (tonumber(fields[3]) or 0) <= now then return {'MISS', pending} end
local due = ARGV[3] == '1' and (tonumber(fields[6]) or 0) <= now
redis.call('HSET', KEYS[1], 'seen', now, 'nextDbAt', due and now + tonumber(ARGV[2]) or (fields[6] or '0'))
return {'HIT', fields[2], pending, (tonumber(fields[5]) or 0) > now and 1 or 0, due and 1 or 0}
`;

const remember = `
if redis.call('HGET', KEYS[1], 'revoked') == '1' then return 0 end
if tonumber(ARGV[4]) > 0 then
  redis.call('HSET', KEYS[1], 'auth', ARGV[1], 'authUntil', ARGV[2], 'seen', ARGV[3], 'nextDbAt', ARGV[4])
else
  redis.call('HSET', KEYS[1], 'auth', ARGV[1], 'authUntil', ARGV[2], 'seen', ARGV[3])
end
redis.call('EXPIRE', KEYS[1], ARGV[5])
return 1
`;

const hint = `
if redis.call('HGET', KEYS[1], 'revoked') == '1' then return 0 end
redis.call('HSET', KEYS[1], 'pending', ARGV[1], 'activeUntil', ARGV[2])
local ttl = redis.call('TTL', KEYS[1])
if ttl == -1 or ttl < tonumber(ARGV[3]) then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
return 1
`;

const clear = `
if redis.call('HGET', KEYS[1], 'pending') == ARGV[1] then redis.call('HDEL', KEYS[1], 'pending') end
return 1
`;

const revoke = `
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'revoked', '1')
redis.call('EXPIRE', KEYS[1], ARGV[1])
return 1
`;

type Tick = { revoked: true } | { revoked: false; pending: string; identity?: AgentIdentity; active?: boolean; due?: boolean };

@Injectable()
export class AgentState {
  private readonly logger = new Logger(AgentState.name);
  private readonly redis?: RedisRest;
  private lastWarning = 0;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.redisUrl && env.redisToken) {
      this.redis = new RedisRest(env.redisUrl, env.redisToken);
    }
  }

  get enabled() { return this.env.agentTransport !== 'postgres' && Boolean(this.redis); }
  get idleSeconds() { return this.env.agentIdleSeconds; }
  get presenceSeconds() { return this.env.agentIdleSeconds * 3 + 30; }

  private key(hash: string) { return `vpshub:agent:${this.env.namespace}:${hash}`; }

  private async eval(script: string, hash: string, args: Array<string | number>) {
    if (!this.redis) throw new RedisUnavailable();
    return this.redis.execute(['EVAL', script, 1, this.key(hash), ...args]);
  }

  async tick(hash: string, poll: boolean): Promise<Tick> {
    const result = await this.eval(tick, hash, [Date.now(), this.env.agentReconcileSeconds * 1000, poll ? 1 : 0]);
    if (!Array.isArray(result)) throw new RedisUnavailable();
    if (result[0] === 'REVOKED') return { revoked: true };
    if (result[0] === 'MISS') return { revoked: false, pending: String(result[1] ?? '') };
    if (result[0] !== 'HIT' || typeof result[1] !== 'string') throw new RedisUnavailable();
    try {
      const parsed = JSON.parse(result[1]) as { id?: unknown; server_id?: unknown; version?: unknown };
      if (typeof parsed.id !== 'string' || typeof parsed.server_id !== 'string' ||
        !/^[a-f\d-]{36}$/i.test(parsed.id) || !/^[a-f\d-]{36}$/i.test(parsed.server_id) ||
        typeof parsed.version !== 'string') throw new RedisUnavailable();
      return { revoked: false, pending: String(result[2] ?? ''), active: result[3] === 1, due: result[4] === 1,
        identity: { id: parsed.id, server_id: parsed.server_id, version: parsed.version,
          poll_interval: this.idleSeconds, last_seen_at: null } };
    } catch { throw new RedisUnavailable(); }
  }

  async remember(hash: string, identity: AgentIdentity, verifiedAt: number, poll: boolean) {
    const now = Date.now();
    const until = verifiedAt + this.env.agentAuthCacheSeconds * 1000;
    if (until <= now) throw new RedisUnavailable();
    const { id, server_id, version } = identity;
    return await this.eval(remember, hash, [JSON.stringify({ id, server_id, version }), until, now,
      poll ? now + this.env.agentReconcileSeconds * 1000 : 0, this.env.agentAuthCacheSeconds + this.presenceSeconds]) === 1;
  }

  private async bestEffort(operation: string, execute: () => Promise<unknown>) {
    if (!this.enabled) return;
    try { await execute(); } catch { this.degraded(operation); }
  }

  degraded(operation: string) {
    const now = Date.now();
    if (now - this.lastWarning < 60_000) return;
    this.lastWarning = now;
    this.logger.warn(`Agent transport degraded (${operation})`);
  }

  signal(hash: string) {
    return this.bestEffort('signal', () => this.eval(hint, hash,
      [randomUUID(), Date.now() + 120_000, this.env.agentReconcileSeconds + 120]));
  }

  clear(hash: string, pending: string) {
    if (!pending) return Promise.resolve();
    return this.bestEffort('clear', () => this.eval(clear, hash, [pending]));
  }

  revoke(hashes: string[]) {
    return Promise.all(hashes.map((hash) => this.bestEffort('revoke',
      () => this.eval(revoke, hash, [this.env.agentAuthCacheSeconds + this.presenceSeconds]))));
  }

  async purge(hashes: string[], namespace: string, deadline: AbortSignal) {
    if (!this.redis) throw new RedisUnavailable();
    for (let start = 0; start < hashes.length; start += 100) {
      // A short revocation marker fences commands already sent to Redis during a transport timeout.
      const results = await this.redis.pipeline(hashes.slice(start, start + 100).map(hash =>
        ['EVAL', revoke, 1, `vpshub:agent:${namespace}:${hash}`, 300]), deadline);
      if (results.some(result => result !== 1)) throw new RedisUnavailable();
    }
  }

  async presence(hashes: string[]) {
    const result = new Map<string, { status: ConnectionStatus; seen: Date | null }>();
    if (!this.enabled || !this.redis || !hashes.length) return result;
    try {
      const values = await this.redis.pipeline(hashes.map((hash) => ['HMGET', this.key(hash), 'seen', 'revoked']));
      const now = Date.now();
      hashes.forEach((hash, index) => {
        const pair = values[index];
        if (!Array.isArray(pair)) return;
        const seen = typeof pair[0] === 'string' ? Number(pair[0]) : NaN;
        const fresh = Number.isSafeInteger(seen) && seen > 0 && seen <= now + 5000;
        result.set(hash, { status: pair[1] === '1' ? 'DISABLED' : fresh
          ? (now - seen <= this.presenceSeconds * 1000 ? 'ONLINE' : 'OFFLINE') : 'UNKNOWN',
        seen: fresh ? new Date(seen) : null });
      });
    } catch { this.degraded('presence'); }
    return result;
  }
}
