import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ENV, type Env } from '../../config/env';
import { Database } from '../../database/database.module';
import { Prisma, type agent_tasks, type servers } from '../../generated/prisma/client';
import { apiError } from '../../common/filters/api-error';
import { hashToken, newRefreshToken } from '../../common/utils/credentials';
import { actions, requireResult, supportedAction, taskTimeout, type Action, type AgentResultDto,
  type PageDto, type RegisterAgentDto, type ServerDto, type ServerPatchDto } from './contracts';
import { AgentState, type AgentIdentity, type ConnectionStatus } from './agent-state';
import { MqttBroker } from './mqtt-broker';

type Tx = Prisma.TransactionClient;
const agentFields = { id: true, server_id: true, version: true, status: true,
  poll_interval: true, last_seen_at: true, installed_at: true, revoked_at: true } as const;
const missing = () => apiError(404, 'SERVER_NOT_FOUND', 'Không tìm thấy máy chủ.');
export const inactiveAgent = () => apiError(401, 'INVALID_AGENT_CREDENTIAL', 'Thông tin xác thực Agent không hợp lệ.');
const invalidToken = () => apiError(401, 'INVALID_REGISTRATION_TOKEN', 'Mã đăng ký hết hạn hoặc không hợp lệ.');
const invalidLease = () => apiError(409, 'INVALID_TASK_LEASE', 'Lượt thực thi đã hết hạn hoặc không hợp lệ.');
const openTasks = ['PENDING', 'RUNNING'];
const heartbeatSeconds = 300;

function publicServer(server: servers, presence?: { status: ConnectionStatus; seen: Date | null }, optimized = false) {
  const { total_ram_bytes, ...fields } = server;
  const lastSeen = presence?.seen ?? server.last_seen_at;
  const legacy = server.status === 'ONLINE' && (!lastSeen || Date.now() - lastSeen.getTime() > 900_000)
    ? 'OFFLINE' : server.status;
  const observed = presence?.status;
  const status = server.status === 'DISABLED' || server.status === 'PENDING' ? server.status
    : observed === 'ONLINE' || observed === 'OFFLINE' ? observed
    : optimized && server.status === 'ONLINE' ? 'OFFLINE' : legacy;
  const connectionStatus = status === 'DISABLED' || status === 'PENDING' ? status
    : optimized ? observed ?? 'UNKNOWN' : status;
  return { ...fields, status, connectionStatus, last_seen_at: lastSeen, total_ram_bytes: total_ram_bytes?.toString() ?? null };
}

function publicTask(task: agent_tasks) {
  const { lease_token: _secret, ...fields } = task;
  return fields;
}

function pageResult<T>(items: T[], query: PageDto, total: number) {
  return { items, page: query.page, limit: query.limit, total };
}

@Injectable()
export class FleetService {
  private readonly serversTable: Prisma.Sql;

  constructor(private readonly db: Database, @Inject(ENV) private readonly env: Env, private readonly state: AgentState,
    private readonly mqtt: MqttBroker) {
    this.serversTable = Prisma.raw(`"${env.databaseSchema}"."servers"`);
  }

  private async serverViews(rows: servers[]) {
    if (!this.state.enabled || !rows.length) return rows.map((server) => publicServer(server));
    const agents = await this.db.agents.findMany({
      where: { server_id: { in: rows.map(({ id }) => id) }, status: 'ACTIVE', revoked_at: null },
      select: { token_hash: true, server_id: true },
    });
    const byServer = new Map(agents.map((agent) => [agent.server_id, agent.token_hash]));
    const presence = await this.state.presence(agents.map(({ token_hash }) => token_hash));
    return rows.map((server) => publicServer(server, presence.get(byServer.get(server.id) ?? ''), byServer.has(server.id)));
  }

  private async owned(client: Tx, userId: string, id: string) {
    const server = await client.servers.findFirst({ where: { id, user_id: userId } });
    if (!server) throw missing();
    return server;
  }

  private async lock(tx: Tx, id: string, owner?: string) {
    const filter = owner ? Prisma.sql`AND user_id = ${owner}::uuid` : Prisma.empty;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM ${this.serversTable} WHERE id = ${id}::uuid ${filter} FOR UPDATE`;
    if (!rows.length) throw (owner ? missing() : inactiveAgent());
    return tx.servers.findUniqueOrThrow({ where: { id } });
  }

  private async audit(tx: Tx, server: servers, action: string, actor: 'USER' | 'AGENT',
    resourceId = server.id, taskId?: string, status = 'SUCCESS') {
    await tx.auditLog.create({ data: {
      userId: actor === 'USER' ? server.user_id : null, server_id: server.id, task_id: taskId,
      actor_type: actor, action, resource_type: taskId ? 'TASK' : 'SERVER', resource_id: resourceId, status,
    } });
  }

  private async registration(tx: Tx, server: servers) {
    if (server.status === 'DISABLED') throw apiError(409, 'SERVER_DISABLED', 'Máy chủ đã bị vô hiệu hóa.');
    const active = await tx.agents.findFirst({ where: { server_id: server.id, revoked_at: null }, select: { id: true } });
    if (active) throw apiError(409, 'AGENT_ALREADY_REGISTERED', 'Hãy thu hồi Agent hiện tại trước khi đăng ký lại.');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 900_000);
    const registrationToken = newRefreshToken();
    await tx.agent_registration_tokens.updateMany({ where: { server_id: server.id, used_at: null, revoked_at: null },
      data: { revoked_at: now } });
    await tx.agent_registration_tokens.create({ data: { server_id: server.id, token_hash: hashToken(registrationToken),
      created_at: now, expires_at: expiresAt } });
    await this.audit(tx, server, 'AGENT_REGISTRATION_TOKEN_CREATED', 'USER');
    return {
      registrationToken, expiresAt,
      installCommand: this.env.agentInstallScript
        ? `curl --proto '=https' --fail --show-error --silent -o vpshub-install.sh '${this.env.agentInstallScript}' && sudo sh ./vpshub-install.sh`
        : null,
    };
  }

  async create(userId: string, input: ServerDto) {
    return this.db.$transaction(async (tx) => {
      const server = await tx.servers.create({ data: { ...input, user_id: userId } });
      await this.audit(tx, server, 'SERVER_CREATED', 'USER');
      return { server: publicServer(server), enrollment: await this.registration(tx, server) };
    });
  }

  async list(userId: string, query: PageDto) {
    const where = { user_id: userId };
    const [rows, total] = await this.db.$transaction([
      this.db.servers.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }] }),
      this.db.servers.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return pageResult(await this.serverViews(rows), query, total);
  }

  async get(userId: string, id: string) {
    const server = (await this.serverViews([await this.owned(this.db, userId, id)]))[0];
    if (!this.mqtt.enabled || server.status === 'DISABLED' || server.status === 'PENDING') return server;
    const agent = await this.db.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null },
      select: { id: true, token_hash: true } });
    if (!agent) return server;
    const connectionStatus = await this.mqtt.connected(agent.id, agent.token_hash);
    return { ...server, connectionStatus, connectionSource: 'MQTT',
      status: connectionStatus === 'UNKNOWN' ? server.status : connectionStatus };
  }

  async patch(userId: string, id: string, input: ServerPatchDto) {
    if (!Object.values(input).some((value) => value !== undefined)) {
      throw apiError(400, 'VALIDATION_ERROR', 'Hãy gửi trường cần cập nhật.');
    }
    const updated = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, id, userId);
      const updated = await tx.servers.update({ where: { id }, data: input });
      await this.audit(tx, server, 'SERVER_UPDATED', 'USER');
      return updated;
    });
    return (await this.serverViews([updated]))[0];
  }

  private async disconnect(tx: Tx, server: servers, disabled: boolean, actor: 'USER' | 'AGENT') {
    const now = new Date();
    const revoked = await tx.agents.updateMany({ where: { server_id: server.id, revoked_at: null },
      data: { revoked_at: now, status: 'REVOKED' } });
    const tokens = await tx.agent_registration_tokens.updateMany({ where: { server_id: server.id, used_at: null, revoked_at: null },
      data: { revoked_at: now } });
    if (disabled || revoked.count || tokens.count) {
      await tx.agent_tasks.updateMany({ where: { server_id: server.id, status: { in: openTasks } },
        data: { status: 'CANCELLED', completed_at: now, lease_token: null, lease_expires_at: null } });
      await tx.servers.update({ where: { id: server.id }, data: {
        status: disabled || server.status === 'DISABLED' ? 'DISABLED' : 'OFFLINE',
      } });
      await this.audit(tx, server, disabled ? 'SERVER_DISABLED' : 'AGENT_REVOKED', actor);
    }
    if (!this.state.enabled && !this.mqtt.enabled) return [];
    return tx.agents.findMany({ where: { server_id: server.id }, select: { id: true, token_hash: true } });
  }

  private async revokeChannels(agents: { id: string; token_hash: string }[]) {
    await Promise.all([
      this.state.revoke(agents.map(({ token_hash }) => token_hash)),
      // No broker operation precedes the PostgreSQL commit.
      Promise.all(agents.map(({ id, token_hash }) => this.mqtt.revoke(id, token_hash))),
    ]);
  }

  async remove(userId: string, id: string) {
    const hashes = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, id, userId);
      return this.disconnect(tx, server, server.status !== 'DISABLED', 'USER');
    });
    await this.revokeChannels(hashes);
    return { ok: true };
  }

  async renew(userId: string, id: string) {
    return this.db.$transaction(async (tx) => this.registration(tx, await this.lock(tx, id, userId)));
  }

  async getAgent(userId: string, id: string) {
    await this.owned(this.db, userId, id);
    const agent = await this.db.agents.findFirst({ where: { server_id: id },
      orderBy: [{ revoked_at: { sort: 'desc', nulls: 'first' } }, { installed_at: 'desc' }, { id: 'desc' }],
      select: { ...agentFields, token_hash: true } });
    if (!agent) return null;
    const { token_hash, ...fields } = agent;
    if (this.mqtt.enabled && agent.status === 'ACTIVE') {
      return { ...fields, connectionStatus: await this.mqtt.connected(agent.id, token_hash), connectionSource: 'MQTT' };
    }
    const presence = this.state.enabled && agent.status === 'ACTIVE'
      ? (await this.state.presence([token_hash])).get(token_hash) : undefined;
    const connectionStatus = agent.status !== 'ACTIVE' ? 'DISABLED'
      : this.state.enabled ? presence?.status ?? 'UNKNOWN'
        : agent.last_seen_at && Date.now() - agent.last_seen_at.getTime() <= 900_000 ? 'ONLINE' : 'OFFLINE';
    return { ...fields, connectionStatus, last_seen_at: presence?.seen ?? fields.last_seen_at };
  }

  async revoke(userId: string, id: string) {
    const hashes = await this.db.$transaction(async (tx) => this.disconnect(tx, await this.lock(tx, id, userId), false, 'USER'));
    await this.revokeChannels(hashes);
    return { ok: true };
  }

  async metrics(userId: string, id: string) {
    await this.owned(this.db, userId, id);
    const row = await this.db.server_metrics.findUnique({ where: { server_id: id } });
    return row && {
      ...Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, typeof value === 'bigint' ? value.toString() : value])),
      collectedAt: row.collected_at,
    };
  }

  async enqueue(userId: string, id: string, action: Action) {
    const { task, hash, agentId } = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, id, userId);
      const agent = await tx.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null },
        select: { id: true, token_hash: true } });
      if (server.status === 'DISABLED' || !agent) throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
      const existing = await tx.agent_tasks.findFirst({ where: { server_id: id, action, status: { in: openTasks } } });
      if (existing) return { task: publicTask(existing), hash: agent.token_hash, agentId: agent.id };
      const task = await tx.agent_tasks.create({ data: {
        server_id: id, requested_by: userId, action, agent_id: agent.id, max_attempts: 2, timeout_seconds: taskTimeout(action),
      } });
      await this.audit(tx, server, 'AGENT_TASK_QUEUED', 'USER', task.id, task.id);
      return { task: publicTask(task), hash: agent.token_hash, agentId: agent.id };
    });
    await Promise.all([this.state.signal(hash), this.mqtt.publish(agentId)]);
    return task;
  }

  async tasks(userId: string, id: string, query: PageDto) {
    await this.owned(this.db, userId, id);
    const where = { server_id: id };
    const [rows, total] = await this.db.$transaction([
      this.db.agent_tasks.findMany({ where, skip: (query.page - 1) * query.limit, take: query.limit,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }] }),
      this.db.agent_tasks.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return pageResult(rows.map(publicTask), query, total);
  }

  async task(userId: string, id: string, taskId: string) {
    await this.owned(this.db, userId, id);
    const task = await this.db.agent_tasks.findFirst({ where: { id: taskId, server_id: id } });
    if (!task) throw apiError(404, 'TASK_NOT_FOUND', 'Không tìm thấy tác vụ.');
    return publicTask(task);
  }

  async register(input: RegisterAgentDto) {
    const candidate = await this.db.agent_registration_tokens.findUnique({
      where: { token_hash: hashToken(input.registrationToken) }, select: { id: true, server_id: true },
    });
    if (!candidate) throw invalidToken();
    const registered = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, candidate.server_id);
      if (server.status === 'DISABLED') throw invalidToken();
      const now = new Date();
      const claimed = await tx.agent_registration_tokens.updateMany({
        where: { id: candidate.id, used_at: null, revoked_at: null, expires_at: { gt: now } }, data: { used_at: now },
      });
      if (claimed.count !== 1) throw invalidToken();
      const existing = await tx.agents.findFirst({ where: { server_id: server.id, revoked_at: null }, select: { id: true } });
      if (existing) throw invalidToken();
      const credential = newRefreshToken();
      const agent = await tx.agents.create({ data: {
        server_id: server.id, token_hash: hashToken(credential), version: input.version,
        capabilities: { actions: [...actions] },
        poll_interval: this.env.agentPollSeconds, last_seen_at: now,
      }, select: agentFields });
      await tx.servers.update({ where: { id: server.id }, data: { status: 'ONLINE', last_seen_at: now } });
      await this.audit(tx, server, 'AGENT_REGISTERED', 'AGENT', agent.id);
      const initial = await tx.agent_tasks.create({ data: {
        server_id: server.id, requested_by: server.user_id, action: 'SYSTEM_INFO', agent_id: agent.id,
        max_attempts: 2, timeout_seconds: taskTimeout('SYSTEM_INFO'),
      } });
      await this.audit(tx, server, 'AGENT_TASK_QUEUED', 'AGENT', initial.id, initial.id);
      return { agentId: agent.id, serverId: server.id, credential,
        pollIntervalSeconds: this.state.enabled ? this.state.idleSeconds : agent.poll_interval };
    });
    await this.state.signal(hashToken(registered.credential));
    return registered;
  }

  async authenticateHash(hash: string) {
    const agent = await this.db.agents.findFirst({ where: { token_hash: hash, status: 'ACTIVE',
      revoked_at: null, servers: { status: { not: 'DISABLED' } } },
    select: { id: true, server_id: true, poll_interval: true, last_seen_at: true, version: true } });
    if (!agent) throw inactiveAgent();
    return agent;
  }

  private async current(tx: Tx, identity: AgentIdentity, hash?: string) {
    const server = await this.lock(tx, identity.server_id);
    const agent = await tx.agents.findFirst({ where: { id: identity.id, server_id: server.id,
      status: 'ACTIVE', revoked_at: null, token_hash: hash }, select: agentFields });
    if (!agent || server.status === 'DISABLED') throw inactiveAgent();
    return { server, agent };
  }

  private async touch(tx: Tx, server: servers, agent: AgentIdentity, now: Date, version?: string) {
    const due = !agent.last_seen_at || now.getTime() - agent.last_seen_at.getTime() >= heartbeatSeconds * 1000;
    if (!due && (!version || version === agent.version)) return;
    await tx.agents.update({ where: { id: agent.id }, data: { last_seen_at: due ? now : undefined, version } });
    if (due) await tx.servers.update({ where: { id: server.id }, data: { last_seen_at: now, status: 'ONLINE' } });
  }

  async heartbeat(identity: AgentIdentity, version?: string) {
    if ((version && version !== identity.version) || !identity.last_seen_at ||
      Date.now() - identity.last_seen_at.getTime() >= heartbeatSeconds * 1000) {
      await this.db.$transaction(async (tx) => {
        const { server, agent } = await this.current(tx, identity);
        await this.touch(tx, server, agent, new Date(), version);
      });
    }
    return { ok: true };
  }

  async selfRevoke(identity: AgentIdentity) {
    const hashes = await this.db.$transaction(async (tx) => {
      const { server } = await this.current(tx, identity);
      return this.disconnect(tx, server, false, 'AGENT');
    });
    await this.revokeChannels(hashes);
    return { ok: true };
  }

  async mqttCredential(hash: string, version?: string) {
    if (!this.mqtt.enabled) throw apiError(404, 'MQTT_DISABLED', 'MQTT chưa được bật.');
    if (this.env.mqttServerlessSingleOwner) {
      const [major, minor, patch] = (version ?? '0.0.0').split('-')[0].split('.').map(Number);
      if (!(major > 0 || minor > 2 || (minor === 2 && patch >= 1))) {
        throw apiError(404, 'MQTT_AGENT_UPGRADE_REQUIRED', 'Agent cần phiên bản 0.2.1 trở lên để dùng MQTT Cloud.');
      }
    }
    const identity = await this.authenticateHash(hash);
    return this.db.$transaction(async (tx) => {
      const { agent } = await this.current(tx, identity, hash);
      // Serialize external credential writes with ownership changes and revocation.
      return this.mqtt.provision(agent.id, hash);
    }, { timeout: 15_000 });
  }

  async mqttClaim(hash: string, version?: string) {
    if (!this.mqtt.enabled) throw apiError(404, 'MQTT_DISABLED', 'MQTT chưa được bật.');
    const identity = await this.authenticateHash(hash);
    const { task, busy, pollIntervalSeconds } = await this.poll(identity, version, false, hash);
    return { task, mode: busy ? 'BUSY' : 'IDLE', pollIntervalSeconds, nextPollAfterSeconds: pollIntervalSeconds };
  }

  async poll(identity: AgentIdentity, version?: string, syncIdle = true, hash?: string) {
    const waiting = await this.db.agent_tasks.findFirst({
      where: { server_id: identity.server_id, agent_id: identity.id, status: { in: openTasks } },
      select: { id: true },
    });
    if (!waiting) {
      if (syncIdle || (version && version !== identity.version)) await this.heartbeat(identity, version);
      return { task: null, pollIntervalSeconds: identity.poll_interval, busy: false };
    }
    return this.db.$transaction(async (tx) => {
      const { server, agent } = await this.current(tx, identity, hash);
      const now = new Date();
      if (syncIdle || (version && version !== agent.version)) await this.touch(tx, server, agent, now, version);
      const scope = { server_id: server.id, agent_id: agent.id };
      const expired = await tx.agent_tasks.findMany({ where: { ...scope, status: 'RUNNING', lease_expires_at: { lte: now } },
        select: { id: true, action: true, attempt_count: true, max_attempts: true } });
      const exhausted = expired.filter((row) => !supportedAction(row.action) || row.attempt_count >= row.max_attempts);
      if (exhausted.length) await tx.agent_tasks.updateMany({
        where: { id: { in: exhausted.map(({ id }) => id) } },
        data: { status: 'TIMEOUT', completed_at: now, error_message: 'TASK_TIMEOUT', lease_token: null, lease_expires_at: null },
      });
      const running = await tx.agent_tasks.findFirst({ where: { ...scope, status: 'RUNNING', lease_expires_at: { gt: now } },
        select: { id: true } });
      if (running) return { task: null, pollIntervalSeconds: 5, busy: true };
      const next = await tx.agent_tasks.findFirst({ where: {
        ...scope, action: { in: [...actions] },
        OR: [{ status: 'PENDING' }, { status: 'RUNNING', lease_expires_at: { lte: now } }],
      }, orderBy: [{ priority: 'desc' }, { created_at: 'asc' }, { id: 'asc' }] });
      if (!next) return { task: null, pollIntervalSeconds: agent.poll_interval, busy: false };
      if (!syncIdle && (!version || version === agent.version)) await this.touch(tx, server, agent, now);
      const leaseToken = randomUUID();
      const deadline = new Date(now.getTime() + (next.timeout_seconds + 30) * 1000);
      await tx.agent_tasks.update({ where: { id: next.id }, data: {
        status: 'RUNNING', lease_token: leaseToken, lease_expires_at: deadline, started_at: now, attempt_count: { increment: 1 },
      } });
      return { task: { id: next.id, action: next.action, payload: next.payload, timeoutSeconds: next.timeout_seconds,
        leaseToken, leaseExpiresAt: deadline }, pollIntervalSeconds: 5, busy: true };
    });
  }

  async result(identity: AgentIdentity, id: string, input: AgentResultDto) {
    return this.db.$transaction(async (tx) => {
      const { server, agent } = await this.current(tx, identity);
      const task = await tx.agent_tasks.findFirst({ where: { id, server_id: server.id, agent_id: agent.id } });
      const now = new Date();
      if (!task || task.lease_token !== input.leaseToken || !supportedAction(task.action)) throw invalidLease();
      const result = requireResult(task.action, input);
      if (task.status === input.status && task.completed_at &&
        (result ? isDeepStrictEqual(task.result, result)
          : task.error_message === input.errorCode)) return { ok: true };
      if (task.status !== 'RUNNING' || !task.lease_expires_at || task.lease_expires_at <= now) throw invalidLease();
      await tx.agent_tasks.update({ where: { id }, data: { status: input.status, completed_at: now, lease_expires_at: null,
        result: (result as Prisma.InputJsonObject | undefined) ?? Prisma.DbNull, error_message: input.errorCode ?? null } });
      if (result && task.action === 'SYSTEM_INFO') {
        await tx.servers.update({ where: { id: server.id }, data: {
          hostname: String(result.hostname), os_name: String(result.osName), os_version: String(result.osVersion),
          architecture: String(result.architecture), kernel_version: String(result.kernel), cpu_model: String(result.cpuModel),
          cpu_cores: Number(result.cpuCores), total_ram_bytes: BigInt(Number(result.totalRamBytes)),
          public_ip: typeof result.ipAddress === 'string' ? result.ipAddress : null,
        } });
      }
      if (result && task.action === 'GET_METRICS') {
        const bytes = (key: string) => BigInt(Number(result[key]));
        const metrics = {
          cpu_usage: Number(result.cpuUsage), load_1m: Number(result.load1m), load_5m: Number(result.load5m),
          load_15m: Number(result.load15m), ram_used_bytes: bytes('ramUsedBytes'), ram_total_bytes: bytes('ramTotalBytes'),
          swap_used_bytes: bytes('swapUsedBytes'), swap_total_bytes: bytes('swapTotalBytes'),
          disk_used_bytes: bytes('diskUsedBytes'), disk_total_bytes: bytes('diskTotalBytes'),
          network_rx_bytes: bytes('networkRxBytes'), network_tx_bytes: bytes('networkTxBytes'),
          network_rx_speed: bytes('networkRxSpeed'), network_tx_speed: bytes('networkTxSpeed'),
          uptime_seconds: bytes('uptimeSeconds'), process_count: Number(result.processCount), collected_at: now,
        };
        await tx.server_metrics.upsert({ where: { server_id: server.id },
          create: { server_id: server.id, ...metrics }, update: metrics });
      }
      await this.audit(tx, server, 'AGENT_TASK_FINISHED', 'AGENT', task.id, task.id,
        input.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED');
      return { ok: true };
    });
  }
}
