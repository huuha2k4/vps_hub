import { Injectable } from '@nestjs/common';
import { RedisUnavailable } from '../../common/utils/redis-rest';
import { AgentState } from './agent-state';
import { FleetService, inactiveAgent } from './fleet.service';

export interface AgentPollingTransport {
  heartbeat(hash: string, version?: string): Promise<{ ok: boolean }>;
  poll(hash: string, version?: string): Promise<{
    task: unknown; pollIntervalSeconds: number; nextPollAfterSeconds: number;
    mode: 'IDLE' | 'ACTIVE' | 'BUSY';
  }>;
}

@Injectable()
export class AgentTransport implements AgentPollingTransport {
  constructor(private readonly fleet: FleetService, private readonly state: AgentState) {}

  async heartbeat(hash: string, version?: string) {
    if (!this.state.enabled) return this.fleet.heartbeat(await this.fleet.authenticateHash(hash), version);

    const verifiedAt = Date.now();
    const cached = await this.state.tick(hash, false);
    if (cached.revoked) throw inactiveAgent();
    if (!cached.identity || (version && version !== cached.identity.version)) {
      const identity = await this.fleet.authenticateHash(hash);
      if (version && version !== identity.version) await this.fleet.heartbeat(identity, version);
      if (!await this.state.remember(hash, { ...identity, version: version ?? identity.version }, verifiedAt, false)) {
        throw inactiveAgent();
      }
    }
    return { ok: true };
  }

  async poll(hash: string, version?: string) {
    if (!this.state.enabled) {
      const { task, busy, pollIntervalSeconds } = await this.fleet.poll(await this.fleet.authenticateHash(hash), version);
      return { task, pollIntervalSeconds, nextPollAfterSeconds: pollIntervalSeconds, mode: busy ? 'BUSY' : 'IDLE' } as const;
    }

    const verifiedAt = Date.now();
    const cached = await this.state.tick(hash, true);
    if (cached.revoked) throw inactiveAgent();
    if (cached.identity && !cached.pending && !cached.due && (!version || version === cached.identity.version)) {
      return this.reply(null, cached.active ? 'ACTIVE' : 'IDLE');
    }

    const revalidate = !cached.identity || cached.due || (version && version !== cached.identity.version);
    const identity = revalidate ? await this.fleet.authenticateHash(hash) : cached.identity;
    if (!identity) throw new RedisUnavailable();
    if (revalidate && !await this.state.remember(hash, identity, verifiedAt, true)) throw inactiveAgent();

    const result = await this.fleet.poll(identity, version, false, hash);
    if (version && version !== identity.version) {
      if (!await this.state.remember(hash, { ...identity, version }, verifiedAt, true)) throw inactiveAgent();
    }
    if (!result.busy) await this.state.clear(hash, cached.pending);
    if (result.busy && !cached.pending) await this.state.signal(hash);
    return this.reply(result.task, result.busy ? 'BUSY' : cached.active || cached.pending ? 'ACTIVE' : 'IDLE');
  }

  private reply<T>(task: T, mode: 'IDLE' | 'ACTIVE' | 'BUSY') {
    const seconds = mode === 'IDLE' ? this.state.idleSeconds : mode === 'BUSY' && !task ? 2 : 5;
    // Phase 2 clients accept only five seconds or more in the legacy field.
    return { task, mode, nextPollAfterSeconds: seconds, pollIntervalSeconds: Math.max(seconds, 5) };
  }
}
