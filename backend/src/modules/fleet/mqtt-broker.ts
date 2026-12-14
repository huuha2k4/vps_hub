import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ENV, type Env } from '../../config/env';
import { apiError } from '../../common/filters/api-error';

export class BrokerUnavailable extends Error {
  constructor() { super('MQTT broker API unavailable'); }
}

export interface WakeBroker {
  publish(agentId: string): Promise<boolean>;
  revoke(agentId: string, tokenHash: string): Promise<void>;
}

@Injectable()
export class MqttBroker implements WakeBroker {
  private readonly logger = new Logger(MqttBroker.name);
  private lastWarning = 0;
  private clients?: { until: number; data: ReturnType<MqttBroker['readClients']> };
  constructor(@Inject(ENV) private readonly env: Env) {}

  get enabled() { return this.env.agentTransport === 'mqtt'; }

  clientId(agentId: string, tokenHash: string) {
    if (this.env.mqttServerlessSingleOwner) {
      const identity = createHmac('sha256', tokenHash).update(this.topic(agentId)).digest('hex').slice(0, 32);
      return `vpshub-${identity}-${agentId}`;
    }
    return 'vpshub-' + createHash('sha256').update(this.env.mqttTopicPrefix).digest('hex').slice(0, 12) + '-' + agentId;
  }

  private topic(agentId: string) { return `${this.env.mqttTopicPrefix}/agents/${agentId}/wake`; }

  private get aclPath() {
    return '/authorization/sources/built_in_database/rules/' + (this.env.mqttServerlessSingleOwner ? 'users' : 'clients');
  }

  private denyRules() {
    const topics = this.env.mqttServerlessSingleOwner ? ['#', '$SYS/#', '$queue/#', '$stream/#'] : ['#'];
    return topics.map(topic => ({ action: 'all', permission: 'deny', topic }));
  }

  private async request(method: string, path: string, body?: unknown, allowed: number[] = [], deadline?: AbortSignal) {
    try {
      const timeout = AbortSignal.timeout(1800);
      const response = await fetch(`${this.env.mqttApiUrl}${path}`, {
        method, redirect: 'error', signal: deadline ? AbortSignal.any([timeout, deadline]) : timeout,
        headers: { Authorization: 'Basic ' + Buffer.from(`${this.env.mqttApiKey}:${this.env.mqttApiSecret}`).toString('base64'),
          Accept: 'application/json', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok && !allowed.includes(response.status)) {
        await response.body?.cancel();
        throw new BrokerUnavailable();
      }
      return response;
    } catch { throw new BrokerUnavailable(); }
  }

  private async send(method: string, path: string, body?: unknown, allowed?: number[], deadline?: AbortSignal) {
    const response = await this.request(method, path, body, allowed, deadline);
    await response.body?.cancel();
    return response.status;
  }

  private async assertBrokerPolicy() {
    if (this.env.mqttServerlessSingleOwner) {
      // Username rules are the identity boundary. Client IDs can be supplied by MQTT clients.
      const response = await this.request('GET', '/authorization/sources/built_in_database/rules/clients?limit=1');
      const { data, meta } = await response.json();
      if (!Array.isArray(data) || data.length || meta?.hasnext === true ||
          (meta?.count !== undefined && meta.count !== 0)) throw new BrokerUnavailable();
      return;
    }
    const paths = ['/authentication', '/authorization/settings', '/authorization/sources'];
    const [auth, settings, authorization] = await Promise.all(paths.map(async path => {
      const response = await this.request('GET', path);
      return response.json();
    }));
    if (!Array.isArray(auth) || auth.length !== 1 ||
        auth[0]?.id !== 'password_based:built_in_database' || auth[0]?.user_id_type !== 'clientid' || auth[0]?.enable !== true ||
        settings?.no_match !== 'deny' || settings?.cache?.enable !== false ||
        !Array.isArray(authorization?.sources) || authorization.sources.length !== 1 ||
        authorization.sources[0]?.type !== 'built_in_database' || authorization.sources[0]?.enable !== true) {
      throw new BrokerUnavailable();
    }
  }

  async provision(agentId: string, tokenHash: string) {
    if (!this.enabled) throw apiError(404, 'MQTT_DISABLED', 'MQTT chưa được bật.');
    const clientId = this.clientId(agentId, tokenHash);
    const topic = this.topic(agentId);
    const password = randomBytes(32).toString('base64url');
    const acl = this.aclPath;
    const users = '/authentication/password_based%3Abuilt_in_database/users';
    try {
      await this.assertBrokerPolicy();
      const scope = this.env.mqttServerlessSingleOwner ? { username: clientId } : { clientid: clientId };
      const rule = { ...scope, rules: [{ action: 'subscribe', permission: 'allow', topic: 'eq ' + topic, qos: [1] },
        ...this.denyRules()] };
      if (await this.send('PUT', `${acl}/${clientId}`, rule, [404]) === 404) await this.send('POST', acl, [rule]);
      const user = { password, is_superuser: false };
      if (await this.send('PUT', `${users}/${clientId}`, user, [404]) === 404) {
        await this.send('POST', users, { ...user, user_id: clientId });
      }
      await this.disconnect(clientId);
      return { brokerUrl: this.env.mqttBrokerUrl, clientId, username: clientId, password, topic,
        keepaliveSeconds: this.env.mqttKeepalive, reconcileSeconds: this.env.mqttReconcile,
        ...(this.env.mqttServerlessSingleOwner ? { wakeMinIntervalSeconds: 5 } : {}),
        fallbackSeconds: this.env.mqttFallback };
    } catch {
      this.degraded('credential provisioning');
      throw apiError(503, 'MQTT_BROKER_UNAVAILABLE', 'Dịch vụ MQTT tạm thời gián đoạn.');
    }
  }

  async publish(agentId: string) {
    if (!this.enabled) return false;
    const payload = JSON.stringify({ eventId: randomUUID(), eventType: 'task.ready', timestamp: new Date().toISOString() });
    try {
      return await this.send('POST', '/publish', { topic: this.topic(agentId), qos: 1, retain: false, payload }) !== 202;
    } catch {
      this.degraded('wake publish');
      return false;
    }
  }

  private async disconnect(id: string, deadline?: AbortSignal) {
    await this.send('DELETE', `/clients/${id}`, undefined, [404], deadline);
    if (!this.env.mqttServerlessSingleOwner) return;
    const response = await this.request('GET', '/clients?' + new URLSearchParams({ username: id, limit: '100' }), undefined, [], deadline);
    const { data, meta } = await response.json() as { data?: { username: string; clientid: string }[]; meta?: { hasnext?: boolean } };
    if (!Array.isArray(data) || data.length >= 100 || meta?.hasnext) throw new BrokerUnavailable();
    for (const client of data) {
      if (client.username === id && client.clientid !== id) {
        await this.send('DELETE', '/clients/' + encodeURIComponent(client.clientid), undefined, [404], deadline);
      }
    }
  }

  async revoke(agentId: string, tokenHash: string) {
    if (!this.enabled) return;
    await this.revokeClient(this.clientId(agentId, tokenHash));
  }

  async revokeClient(id: string, deadline?: AbortSignal) {
    if (!this.enabled || !/^vpshub-(?:[a-f0-9]{12}|[a-f0-9]{32})-[a-f0-9-]{36}$/.test(id)) return false;
    this.clients = undefined;
    if (this.env.mqttServerlessSingleOwner) {
      try {
        await this.send('PUT', `${this.aclPath}/${id}`, { username: id, rules: this.denyRules() }, [404], deadline);
      } catch { this.degraded('credential revocation'); }
    }
    try {
      await this.send('DELETE', `/authentication/password_based%3Abuilt_in_database/users/${id}`, undefined, [404], deadline);
      await this.disconnect(id, deadline);
      await this.send('DELETE', `${this.aclPath}/${id}`, undefined, [404], deadline);
      return true;
    } catch {
      this.degraded('credential revocation');
      return false;
    }
  }

  async connected(agentId: string, tokenHash: string): Promise<'ONLINE' | 'OFFLINE' | 'UNKNOWN'> {
    try {
      const id = this.clientId(agentId, tokenHash);
      const response = await this.request('GET', `/clients/${id}`, undefined, [404]);
      if (response.status === 404) {
        await response.body?.cancel();
        return 'OFFLINE';
      }
      const data = await response.json() as { connected?: boolean; username?: string };
      if (this.env.mqttServerlessSingleOwner && data.username !== id) return 'UNKNOWN';
      return data.connected === true ? 'ONLINE' : data.connected === false ? 'OFFLINE' : 'UNKNOWN';
    } catch {
      this.degraded('presence lookup');
      return 'UNKNOWN';
    }
  }

  async batchPresence(agents: { id: string; token_hash: string }[]) {
    const observed = new Map<string, { status: 'ONLINE' | 'OFFLINE'; at: Date }>();
    if (!this.enabled || !agents.length) return observed;
    if (!this.clients || this.clients.until <= Date.now()) {
      this.clients = { until: Date.now() + 10_000, data: this.readClients() };
    }
    const snapshot = await this.clients.data;
    if (!snapshot) return observed;
    for (const agent of agents) {
      const clientId = this.clientId(agent.id, agent.token_hash);
      const client = snapshot.clients.get(clientId);
      if (client && (!this.env.mqttServerlessSingleOwner || client.username === clientId) && typeof client.connected === 'boolean') {
        observed.set(agent.id, { status: client.connected ? 'ONLINE' : 'OFFLINE', at: snapshot.at });
      } else if (!client && snapshot.complete) {
        observed.set(agent.id, { status: 'OFFLINE', at: snapshot.at });
      }
    }
    return observed;
  }

  private async readClients() {
    try {
      const response = await this.request('GET', '/clients?limit=100&page=1');
      const { data, meta } = await response.json() as { data?: { clientid: string; username?: string; connected?: boolean }[];
        meta?: { hasnext?: boolean; count?: number; limit?: number; page?: number } };
      if (!Array.isArray(data)) return null;
      const complete = meta?.hasnext === false && typeof meta.count === 'number' && meta.count <= data.length && meta.page === 1;
      return { at: new Date(), complete, clients: new Map(data.map(client => [client.clientid, client])) };
    } catch {
      this.degraded('batch presence lookup');
      return null;
    }
  }

  private degraded(operation: string) {
    if (Date.now() - this.lastWarning < 60_000) return;
    this.lastWarning = Date.now();
    this.logger.warn(`MQTT degraded (${operation}); PostgreSQL remains authoritative`);
  }
}
