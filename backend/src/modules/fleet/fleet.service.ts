import { checkedDockerInput, checkedDockerProgress, dockerAction, type DockerRequestDto } from './docker-contracts';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ENV, type Env } from '../../config/env';
import { Database } from '../../database/database.module';
import { Prisma, type agent_tasks, type agents, type servers } from '../../generated/prisma/client';
import { apiError } from '../../common/filters/api-error';
import { hashToken, newRefreshToken } from '../../common/utils/credentials';
import { actions, publicAddress, requireResult, supportedAction, taskTimeout, type Action, type AgentResultDto,
  type AgentPageDto, type AgentPermissionsDto, type PageDto, type RegisterAgentDto, type ServerDto, type ServerPatchDto, type TaskPageDto } from './contracts';
import { AgentState, type AgentIdentity, type ConnectionStatus } from './agent-state';
import { MqttBroker } from './mqtt-broker';
import { AgentRelease } from './agent-release';
import { compareVersions } from '../../common/utils/agent-version';
import { FileCache } from './file-cache';
import { archiveAction, cancellableTask, supportsDocker, checkedDownload, checkedFileInput, checkedFileResult, checkedTransferPath, fileAction, fileActions, fileActionsFor, supportsFiles, supportsAdvancedFiles, supportsArchives, transferAction, writeFileActions as writeActions, type BeginDownloadDto, type BeginUploadDto, type FileRequestDto, type FileResultDto } from './file-contracts';
import { finalStagingSweepDelayMs, readR2Configuration, R2Storage } from './r2-storage';

type Tx = Prisma.TransactionClient;
type CleanupStep = { dueAt: number; attempts: number };
type CleanupWork = {
  redis?: CleanupStep & { target: string; namespace: string; hashes: string[] };
  mqtt?: CleanupStep & { target?: string; clients: string[] };
  r2?: CleanupStep & { target: string; verifyAfter: number };
};
type DeletedServerDetails = {
  deletedServerId: string; deletedServerOwnerId: string;
  cleanup?: CleanupWork; cleanupNextAt?: number;
  mqttPending?: boolean; mqttClients?: string[];
};
const agentFields = { id: true, server_id: true, version: true, status: true,
  poll_interval: true, last_seen_at: true, installed_at: true, revoked_at: true } as const;
const permissionsAction = 'AGENT_PERMISSIONS_REPORTED';
const missing = () => apiError(404, 'SERVER_NOT_FOUND', 'Không tìm thấy máy chủ.');
export const inactiveAgent = () => apiError(401, 'INVALID_AGENT_CREDENTIAL', 'Thông tin xác thực Agent không hợp lệ.');
const invalidToken = () => apiError(401, 'INVALID_REGISTRATION_TOKEN', 'Mã đăng ký hết hạn hoặc không hợp lệ.');
const invalidLease = () => apiError(409, 'INVALID_TASK_LEASE', 'Lượt thực thi đã hết hạn hoặc không hợp lệ.');
const openTasks = ['PENDING', 'RUNNING'];
const allActions = [...actions, ...fileActions];
const heartbeatSeconds = 300;
const queueLifetimeMs = 10 * 60_000;
const heartbeatFreshMs = 900_000;
const transferPartBytes = 16 * 1024 * 1024;
const boundedSetting = (name: string, fallback: number, min: number, max: number) => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
};
const r2Object = (server: string, id: string) => `vpshub-transfers/${server}/${id}`;
const transferUnavailable = () => apiError(503, 'FILE_STORAGE_UNAVAILABLE', 'Kho truyền tệp chưa khả dụng.');
type UploadGrant = BeginUploadDto & { key: string; uploadId?: string; taskId?: string };
const agentPresenceFields = { ...agentFields, token_hash: true } as const;
type PresenceAgent = Pick<agents, keyof typeof agentPresenceFields>;
type Presence = { status: ConnectionStatus; seen: Date | null };
const snapshotFreshMs: Record<Action, number> = {
  SYSTEM_INFO: 24 * 3600_000, GET_METRICS: 5 * 60_000, LIST_PROCESSES: 5 * 60_000, LIST_PORTS: 5 * 60_000,
  DETECT_SOFTWARE: 24 * 3600_000,
};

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
  const queueExpiresAt = allActions.some(action => action === task.action) ? new Date(task.created_at.getTime() + queueLifetimeMs) : null;
  const expired = task.status === 'PENDING' && queueExpiresAt && queueExpiresAt.getTime() <= Date.now();
  const leaseExpired = fileAction(task.action) && task.status === 'RUNNING' && task.lease_expires_at && task.lease_expires_at.getTime() <= Date.now();
  return { ...fields, queueExpiresAt, ...(expired || leaseExpired ? { status: 'TIMEOUT', error_message: expired ? 'TASK_QUEUE_EXPIRED'
    : task.action === 'DOCKER_WRITE' ? 'DOCKER_OUTCOME_UNKNOWN' : writeActions.includes(task.action) ? 'FILE_WRITE_OUTCOME_UNKNOWN' : 'TASK_TIMEOUT',
    completed_at: expired ? queueExpiresAt : task.lease_expires_at } : {}) };
}

function pageResult<T>(items: T[], query: PageDto, total: number) {
  return { items, page: query.page, limit: query.limit, total };
}

@Injectable()
export class FleetService implements OnModuleDestroy {
  private readonly logger = new Logger(FleetService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private readonly serversTable: Prisma.Sql;
  private readonly tasksTable: Prisma.Sql;
  private readonly auditTable: Prisma.Sql;
  private readonly r2?: R2Storage;
  private readonly transferMax = boundedSetting('FILE_TRANSFER_MAX_MIB', 1024, 1, 1024) * 1024 ** 2;
  private readonly transferSeconds = boundedSetting('FILE_TRANSFER_SESSION_SECONDS', 2700, 300, 7200);
  private readonly transferSlots = boundedSetting('FILE_TRANSFER_MAX_CONCURRENT', 2, 1, 3);

  constructor(private readonly db: Database, @Inject(ENV) private readonly env: Env, private readonly state: AgentState,
    private readonly mqtt: MqttBroker, private readonly release: AgentRelease, private readonly files: FileCache) {
    this.serversTable = Prisma.raw(`"${env.databaseSchema}"."servers"`);
    this.tasksTable = Prisma.raw(`"${env.databaseSchema}"."agent_tasks"`);
    this.auditTable = Prisma.raw(`"${env.databaseSchema}"."audit_logs"`);
    const config = readR2Configuration();
    if (config) this.r2 = new R2Storage(config);
  }

  startDeletedServerCleanup() {
    if (this.cleanupTimer || !this.files.cleanupTarget && !this.mqtt.enabled && !this.r2) return;
    const run = () => void this.runDeletedServerCleanup().catch(() => this.logger.warn('Deleted server cleanup could not run'));
    this.cleanupTimer = setInterval(run, 30_000).unref();
    run();
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
    this.r2?.close();
  }

  private connection(server: Pick<servers, 'status' | 'last_seen_at' | 'updated_at'>, agent?: PresenceAgent, presence?: Presence,
    broker?: 'ONLINE' | 'OFFLINE' | 'UNKNOWN', brokerAt?: Date) {
    const now = new Date();
    const lastContactAt = [presence?.seen, agent?.last_seen_at ?? (!agent ? server.last_seen_at : null)]
      .reduce<Date | null>((recent, value) => value && (!recent || value > recent) ? value : recent, null);
    const pgFresh = agent?.last_seen_at && now.getTime() - agent.last_seen_at.getTime() <= heartbeatFreshMs;
    let connectionStatus: ConnectionStatus = 'UNKNOWN';
    let connectionSource: 'REGISTRY' | 'MQTT' | 'REDIS' | 'POSTGRES' | 'NONE' = 'NONE';
    let observedTransport: 'MQTT' | 'REDIS' | 'POSTGRES' | null = null;
    let connectionUpdatedAt: Date | null = null;
    if (server.status === 'DISABLED' || (agent && agent.status !== 'ACTIVE')) {
      connectionStatus = 'DISABLED'; connectionSource = 'REGISTRY'; connectionUpdatedAt = agent?.revoked_at ?? server.updated_at;
    } else if (server.status === 'PENDING' || (!agent && server.status === 'OFFLINE')) {
      connectionStatus = server.status; connectionSource = 'REGISTRY'; connectionUpdatedAt = server.updated_at;
    } else if (broker === 'ONLINE') {
      connectionStatus = 'ONLINE'; connectionSource = 'MQTT'; observedTransport = 'MQTT'; connectionUpdatedAt = brokerAt ?? now;
    } else if (presence?.status === 'ONLINE') {
      connectionStatus = 'ONLINE'; connectionSource = 'REDIS'; observedTransport = 'REDIS'; connectionUpdatedAt = presence.seen;
    } else if (pgFresh && !this.state.enabled && !this.mqtt.enabled) {
      connectionStatus = 'ONLINE'; connectionSource = 'POSTGRES'; connectionUpdatedAt = agent.last_seen_at;
      observedTransport = 'POSTGRES';
    } else if (broker === 'OFFLINE' || (!this.mqtt.enabled && (presence?.status === 'OFFLINE' || (!this.state.enabled && agent?.last_seen_at)))) {
      connectionStatus = 'OFFLINE';
      connectionSource = broker === 'OFFLINE' ? 'MQTT' : presence?.status === 'OFFLINE' ? 'REDIS' : 'POSTGRES';
      connectionUpdatedAt = broker === 'OFFLINE' ? brokerAt ?? now : new Date((lastContactAt?.getTime() ?? 0) +
        (connectionSource === 'REDIS' ? this.state.presenceSeconds * 1000 : heartbeatFreshMs));
    }
    return { connectionStatus, connectionSource, lastContactAt, connectionUpdatedAt, connectionCheckedAt: now,
      configuredTransport: this.env.agentTransport.toUpperCase(), observedTransport,
      canRefresh: Boolean(agent?.status === 'ACTIVE' && (connectionStatus === 'ONLINE' || connectionStatus === 'UNKNOWN')) };
  }

  private async detailConnection(server: servers, agent: PresenceAgent | null) {
    const active = agent?.status === 'ACTIVE' && server.status !== 'DISABLED' ? agent : null;
    const [presence, broker] = await Promise.all([
      this.state.presence(active ? [active.token_hash] : []),
      active && this.mqtt.enabled ? this.mqtt.connected(active.id, active.token_hash) : undefined,
    ]);
    return this.connection(server, agent ?? undefined, presence.get(active?.token_hash ?? ''), broker);
  }

  private async serverViews(rows: servers[]) {
    if (!rows.length) return [];
    const agents = await this.db.agents.findMany({
      where: { server_id: { in: rows.map(({ id }) => id) }, status: 'ACTIVE', revoked_at: null },
      select: agentPresenceFields,
    });
    const byServer = new Map(agents.map((agent) => [agent.server_id, agent]));
    const [presence, broker] = await Promise.all([
      this.state.presence(agents.map(({ token_hash }) => token_hash)), this.mqtt.batchPresence(agents),
    ]);
    return rows.map((server) => {
      const agent = byServer.get(server.id);
      const evidence = presence.get(agent?.token_hash ?? '');
      const brokerEvidence = broker.get(agent?.id ?? '');
      const connection = this.connection(server, agent, evidence, brokerEvidence?.status, brokerEvidence?.at);
      return { ...publicServer(server, { status: connection.connectionStatus, seen: connection.lastContactAt }, this.state.enabled), ...connection };
    });
  }

  private async owned(client: Tx, userId: string, id: string) {
    const server = await client.servers.findFirst({ where: { id, user_id: userId } });
    if (!server) throw missing();
    return server;
  }

  private async lockServerRow(tx: Tx, id: string, owner?: string) {
    const filter = owner ? Prisma.sql`AND user_id = ${owner}::uuid` : Prisma.empty;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM ${this.serversTable} WHERE id = ${id}::uuid ${filter} FOR UPDATE`;
    return rows.length > 0;
  }

  private async lock(tx: Tx, id: string, owner?: string, notFound = owner ? missing : inactiveAgent) {
    if (!await this.lockServerRow(tx, id, owner)) throw notFound();
    return tx.servers.findUniqueOrThrow({ where: { id } });
  }

  async signalAgent(serverId: string, hash: string) {
    if (!this.state.enabled) return;
    await this.db.$transaction(async tx => {
      if (await this.lockServerRow(tx, serverId)) await this.state.signal(hash);
    }).catch(() => this.state.degraded('signal'));
  }

  async rememberAgent(hash: string, identity: AgentIdentity, verifiedAt: number, poll: boolean) {
    return this.db.$transaction(async tx => {
      await this.current(tx, identity, hash);
      return this.state.remember(hash, identity, verifiedAt, poll);
    });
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
      installCommand: this.release.command(),
      installerUrl: this.release.installerUrl,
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
    const server = await this.owned(this.db, userId, id);
    const agent = await this.db.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null }, select: agentPresenceFields });
    const connection = await this.detailConnection(server, agent);
    return { ...publicServer(server, { status: connection.connectionStatus, seen: connection.lastContactAt }), ...connection };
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

  async removePermanently(userId: string, id: string) {
    const auditId = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, id, userId);
      const { id: serverId, user_id: ownerId } = server;
      const agents = await tx.agents.findMany({ where: { server_id: serverId }, select: { id: true, token_hash: true } });
      const mqttClients = this.mqtt.enabled ? agents.map(agent => this.mqtt.clientId(agent.id, agent.token_hash)) : [];
      // Preserve the server and task association before the foreign keys are detached.
      await tx.$executeRaw`
        UPDATE ${this.auditTable}
        SET details = details || jsonb_build_object('deletedServerId', server_id, 'deletedServerOwnerId', ${ownerId}::uuid,
                                                    'deletedTaskId', task_id)
        WHERE server_id = ${serverId}::uuid`;
      await tx.agent_tasks.deleteMany({ where: { server_id: serverId } });
      await tx.agents.deleteMany({ where: { server_id: serverId } });
      // The database cascades metrics and enrollment tokens, and detaches the audit foreign keys.
      await tx.servers.delete({ where: { id: serverId } });
      const step = { attempts: 0, dueAt: Date.now() };
      const redisTarget = this.files.cleanupTarget;
      const cleanup: CleanupWork = {
        ...(redisTarget && { redis: { ...step, target: redisTarget, namespace: this.env.namespace,
          hashes: agents.map(agent => agent.token_hash) } }),
        ...(mqttClients.length && { mqtt: { ...step, target: this.mqttCleanupTarget(), clients: mqttClients } }),
        ...(this.r2 && { r2: { ...step, target: this.r2.cleanupTarget, verifyAfter: step.dueAt + finalStagingSweepDelayMs } }),
      };
      const pending = Object.keys(cleanup).length > 0;
      const log = await tx.auditLog.create({ data: {
        userId: ownerId, action: 'SERVER_DELETED', resource_type: 'SERVER', resource_id: serverId,
        details: { deletedServerId: serverId, deletedServerOwnerId: ownerId,
          ...(pending && { cleanup, cleanupNextAt: step.dueAt }) },
      }, select: { id: true } });
      return pending ? log.id : null;
    }, { timeout: 20_000 });

    if (auditId) await this.processDeletedServerCleanup(auditId)
      .catch(() => this.logger.warn('Deleted server cleanup deferred'));
    return { ok: true };
  }

  private mqttCleanupTarget() {
    return createHash('sha256').update(JSON.stringify([this.env.mqttApiUrl, this.env.mqttServerlessSingleOwner])).digest('hex');
  }

  async runDeletedServerCleanup() {
    const deadline = Date.now() + 18_000;
    let processed = 0;
    while (processed < 10 && Date.now() < deadline && await this.processDeletedServerCleanup()) {
      processed++;
    }
    return processed;
  }

  private processDeletedServerCleanup(auditId?: string) {
    return this.db.$transaction(async tx => {
      // One server per database schema at a time. A process or connection loss releases the lock.
      const [{ acquired }] = await tx.$queryRaw<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${'vpshub:server-cleanup:' + this.env.databaseSchema}::text, 0)) AS acquired`;
      if (!acquired) return false;
      const now = Date.now();
      const filter = auditId ? Prisma.sql`AND id = ${auditId}::uuid` : Prisma.empty;
      const [row] = await tx.$queryRaw<{ id: string; resource_id: string; details: DeletedServerDetails }[]>`
        SELECT id, resource_id, details FROM ${this.auditTable}
        WHERE action = 'SERVER_DELETED' ${filter}
          AND ((details->>'cleanupNextAt')::bigint <= ${now}::bigint OR details->'mqttPending' = 'true'::jsonb)
        ORDER BY COALESCE((details->>'cleanupNextAt')::bigint, 0), created_at, id
        LIMIT 1 FOR UPDATE`;
      if (!row) return false;
      const { id, resource_id: serverId, details } = row;
      const work = details.cleanup ?? {};
      if (details.mqttPending && details.mqttClients?.length) {
        work.mqtt ??= { attempts: 0, dueAt: now, clients: details.mqttClients };
      }
      const deadline = AbortSignal.timeout(7_000);
      const attempt = async <T extends CleanupStep>(step: T | undefined, operation: (step: T) => Promise<number | void>) => {
        if (!step || step.dueAt > now) return step;
        try {
          const next = await operation(step);
          return next === undefined ? undefined : { ...step, attempts: 0, dueAt: next };
        } catch {
          const attempts = Math.min(step.attempts + 1, 16);
          return { ...step, attempts, dueAt: Date.now() + Math.min(900, 15 * 2 ** (attempts - 1)) * 1000 };
        }
      };
      const [redis, mqtt, r2] = await Promise.all([
        attempt(work.redis, async step => {
          if (this.files.cleanupTarget !== step.target) throw new Error('Redis cleanup target unavailable');
          const results = await Promise.allSettled([
            this.state.purge(step.hashes, step.namespace, deadline),
            this.files.purgeServer(details.deletedServerOwnerId, serverId, step.namespace, deadline),
          ]);
          if (results.some(result => result.status === 'rejected')) throw new Error('Redis cleanup incomplete');
        }),
        attempt(work.mqtt, async step => {
          if (!this.mqtt.enabled || step.target && step.target !== this.mqttCleanupTarget()) throw new Error('MQTT cleanup target unavailable');
          const remaining: string[] = [];
          for (let start = 0; start < step.clients.length; start += 4) {
            if (deadline.aborted) {
              remaining.push(...step.clients.slice(start));
              break;
            }
            const clients = step.clients.slice(start, start + 4);
            const results = await Promise.all(clients.map(client => this.mqtt.revokeClient(client, deadline)));
            remaining.push(...clients.filter((_, index) => !results[index]));
          }
          step.clients = remaining;
          if (remaining.length) throw new Error('MQTT cleanup incomplete');
        }),
        attempt(work.r2, async step => {
          if (this.r2?.cleanupTarget !== step.target) throw new Error('R2 cleanup target unavailable');
          await this.r2.purgeServer(serverId);
          // A sweep started before this point cannot confirm that all previously signed writes have expired.
          if (now < step.verifyAfter) return step.verifyAfter;
        }),
      ]);
      const cleanup: CleanupWork = { ...(redis && { redis }), ...(mqtt && { mqtt }), ...(r2 && { r2 }) };
      const nextAt = Math.min(...Object.values(cleanup).map(step => step.dueAt));
      await tx.auditLog.update({ where: { id }, data: { details: {
        deletedServerId: details.deletedServerId ?? serverId, deletedServerOwnerId: details.deletedServerOwnerId,
        ...(Number.isFinite(nextAt) && { cleanup, cleanupNextAt: nextAt }),
      } } });
      return true;
    }, { timeout: 12_000 });
  }

  async renew(userId: string, id: string) {
    return this.db.$transaction(async (tx) => this.registration(tx, await this.lock(tx, id, userId)));
  }

  async getAgent(userId: string, id: string) {
    const server = await this.owned(this.db, userId, id);
    const agent = await this.db.agents.findFirst({ where: { server_id: id },
      orderBy: [{ revoked_at: { sort: 'desc', nulls: 'first' } }, { installed_at: 'desc' }, { id: 'desc' }],
      select: agentPresenceFields });
    if (!agent) return null;
    const { token_hash, ...fields } = agent;
    const [connection, release, report] = await Promise.all([this.detailConnection(server, agent), this.release.metadata(),
      agent.status === 'ACTIVE' ? this.lastPermissions(this.db, server.id, agent.id) : null]);
    const details = report?.details as { version?: string; permissions?: AgentPermissionsDto } | undefined;
    return { ...fields, ...connection, last_seen_at: connection.lastContactAt, architecture: server.architecture,
      permissions: details?.version === agent.version ? details.permissions ?? null : null,
      fileManagerSupported: supportsFiles(agent.version), advancedFileManagerSupported: supportsAdvancedFiles(agent.version),
      archiveManagerSupported: supportsArchives(agent.version),
      dockerManagerAvailable: Boolean(this.env.redisUrl && this.env.redisToken && supportsDocker(agent.version)),
      fileTransferAvailable: Boolean(this.r2 && this.env.redisUrl && this.env.redisToken && supportsArchives(agent.version)),
      fileManagerAvailable: Boolean(this.env.redisUrl && this.env.redisToken),
      ...this.release.status(agent.version, release) };
  }

  async listAgents(userId: string, query: AgentPageDto) {
    const search = query.search;
    const where: Prisma.agentsWhereInput = { servers: { user_id: userId }, ...(search ? { OR: [
      { servers: { name: { contains: search, mode: 'insensitive' } } }, { version: { contains: search, mode: 'insensitive' } },
      ...(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(search) ? [{ id: search }] : []),
    ] } : {}) };
    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await this.db.$transaction([
      this.db.agents.findMany({ where, ...(query.status ? {} : { skip, take: query.limit }),
        select: { ...agentPresenceFields, servers: { select: { name: true, status: true, last_seen_at: true, updated_at: true, architecture: true } } },
        orderBy: [{ installed_at: 'desc' }, { id: 'desc' }] }),
      this.db.agents.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const [release, broker] = await Promise.all([rows.length ? this.release.metadata() : { latestVersion: null, releaseNotesUrl: null },
      this.mqtt.batchPresence(rows.filter(agent => agent.status === 'ACTIVE'))]);
    const items = [];
    for (let start = 0; start < rows.length; start += 100) {
      const batch = rows.slice(start, start + 100);
      const presence = await this.state.presence(batch.filter(agent => agent.status === 'ACTIVE').map(agent => agent.token_hash));
      for (const { servers: server, token_hash, ...agent } of batch) {
        const evidence = broker.get(agent.id);
        const connection = this.connection(server, { ...agent, token_hash }, presence.get(token_hash), evidence?.status, evidence?.at);
        if (query.status && query.status !== connection.connectionStatus) continue;
        items.push({ ...agent, serverName: server.name, architecture: server.architecture, ...connection,
          last_seen_at: connection.lastContactAt, ...this.release.status(agent.version, release) });
      }
    }
    return query.status ? pageResult(items.slice(skip, skip + query.limit), query, items.length) : pageResult(items, query, total);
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
    const server = await this.owned(this.db, userId, id);
    const candidate = await this.db.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null }, select: agentPresenceFields });
    if (!candidate || server.status === 'DISABLED') throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
    const connection = await this.detailConnection(server, candidate);
    if (connection.connectionStatus === 'OFFLINE') throw apiError(409, 'AGENT_OFFLINE', 'Agent đang ngoại tuyến.');
    const { task, hash, agentId, created } = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, id, userId);
      const agent = await tx.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null },
        select: { id: true, token_hash: true } });
      if (server.status === 'DISABLED' || agent?.id !== candidate.id) throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
      const { task, created } = await this.queueTask(tx, server, agent.id, action, 'USER');
      return { task: publicTask(task), hash: agent.token_hash, agentId: agent.id, created };
    });
    if (created) await Promise.all([this.signalAgent(id, hash), this.mqtt.publish(agentId)]);
    return task;
  }

  async enqueueFile(userId: string, id: string, request: FileRequestDto) {
    if (transferAction(request.action)) throw apiError(400, 'FILE_INVALID_PATH', 'Hãy dùng API phiên truyền tệp.');
    return this.enqueueFileTask(userId, id, request, checkedFileInput(request));
  }

  async enqueueDocker(userId: string, id: string, request: DockerRequestDto) {
    const { action, input, timeout } = checkedDockerInput(request.input);
    return this.enqueueFileTask(userId, id, { ...request, action }, input, timeout);
  }

  private async enqueueFileTask(userId: string, id: string, request: FileRequestDto, input: Record<string, unknown>, timeout?: number) {
    const server = await this.owned(this.db, userId, id);
    const active = await this.db.agents.findFirst({ where: { server_id: id, status: 'ACTIVE', revoked_at: null }, select: agentPresenceFields });
    if (!active || server.status === 'DISABLED') throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
    if (!fileActionsFor(active.version).includes(request.action)) throw apiError(409, 'FILE_AGENT_UPGRADE_REQUIRED', 'Phiên bản Agent hiện tại chưa hỗ trợ thao tác tệp này.');
    if ((await this.detailConnection(server, active)).connectionStatus === 'OFFLINE') throw apiError(409, 'AGENT_OFFLINE', 'Agent đang ngoại tuyến.');

    const { task, created } = await this.db.$transaction(async tx => {
      const locked = await this.lock(tx, id, userId);
      const agent = await tx.agents.findFirst({ where: { id: active.id, server_id: id, status: 'ACTIVE', revoked_at: null }, select: { id: true, version: true } });
      if (!agent || locked.status === 'DISABLED') throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
      if (!fileActionsFor(agent.version).includes(request.action)) throw apiError(409, 'FILE_AGENT_UPGRADE_REQUIRED', 'Phiên bản Agent hiện tại chưa hỗ trợ thao tác tệp này.');
      const idempotency_key = `file:${request.requestId}`;
      const existing = await tx.agent_tasks.findUnique({ where: { server_id_idempotency_key: { server_id: id, idempotency_key } } });
      if (existing) {
        const cached = await this.files.get(existing, 'input');
        if (existing.action !== request.action || (cached && !isDeepStrictEqual(cached, input))) {
          throw apiError(409, 'FILE_REQUEST_CONFLICT', 'Mã yêu cầu đã được dùng cho thao tác khác.');
        }
        return { task: existing, created: false };
      }
      const now = new Date();
      const pending = await tx.agent_tasks.count({ where: { server_id: id, agent_id: agent.id, action: { in: [...fileActions] }, OR: [
        { status: 'PENDING', created_at: { gt: new Date(now.getTime() - queueLifetimeMs) } },
        { status: 'RUNNING', lease_expires_at: { gt: now } },
      ] } });
      if (pending >= (dockerAction(request.action) ? 1 : 3)) throw apiError(429, 'FILE_QUEUE_BUSY', 'Đang có thao tác tệp chờ Agent xử lý.');
      const task = await tx.agent_tasks.create({ data: { server_id: id, requested_by: userId, agent_id: agent.id,
        action: request.action, idempotency_key, max_attempts: 1, timeout_seconds: timeout ?? (archiveAction(request.action) || transferAction(request.action) ? 900 : 15) } });
      await this.files.put(task, 'input', input, transferAction(request.action) ? 1800 : 720);
      const auditAction = dockerAction(request.action) ? `${request.action}_${String(input.operation).replaceAll('-', '_').toUpperCase()}` : request.action;
      await this.audit(tx, locked, auditAction, 'USER', task.id, task.id);
      return { task, created: true };
    }, { timeout: 8000 });
    if (created) await Promise.all([this.signalAgent(id, active.token_hash), this.mqtt.publish(active.id)]);
    return publicTask(task);
  }

  private storage() {
    if (!this.r2 || !this.env.redisUrl || !this.env.redisToken) throw transferUnavailable();
    return this.r2;
  }

  async beginUpload(userId: string, serverId: string, input: BeginUploadDto) {
    checkedTransferPath(input.root, input.path);
    if (input.size > this.transferMax) throw apiError(413, 'FILE_OPERATION_LIMIT', 'Tệp vượt giới hạn tải lên đã cấu hình.');
    const r2 = this.storage();
    const agent = await this.getAgent(userId, serverId);
    if (!agent || agent.status !== 'ACTIVE' || !agent.fileTransferAvailable || agent.connectionStatus === 'OFFLINE') {
      throw apiError(409, 'AGENT_UNAVAILABLE', 'Agent chưa sẵn sàng để tải lên.');
    }
    return this.db.$transaction(async tx => {
      const server = await this.lock(tx, serverId, userId);
      if (server.status === 'DISABLED') throw apiError(409, 'AGENT_UNAVAILABLE', 'Agent chưa sẵn sàng để tải lên.');
      const id = randomUUID();
      const scope = { id, server_id: server.id, requested_by: server.user_id };
      const key = r2Object(server.id, id);
      if (!await this.files.reserveUpload(scope, this.transferSlots, this.transferSeconds)) {
        throw apiError(429, 'FILE_QUEUE_BUSY', 'Đã đạt giới hạn phiên tải lên đồng thời của VPS.');
      }
      let uploadId: string | undefined;
      try {
        if (input.size === 0) await r2.empty(key);
        else {
          uploadId = (await r2.begin(key)).UploadId;
          if (!uploadId) throw transferUnavailable();
        }
        await this.files.put(scope, 'upload', { ...input, key, uploadId }, this.transferSeconds);
      } catch {
        if (uploadId) await r2.abort(key, uploadId).catch(() => undefined);
        else if (input.size === 0) await r2.delete(key).catch(() => undefined);
        await this.files.releaseUpload(scope).catch(() => undefined);
        throw transferUnavailable();
      }
      return { id, partSize: transferPartBytes };
    }, { timeout: 30_000 });
  }

  private async uploadGrant(userId: string, serverId: string, id: string, tx?: Tx) {
    const server = tx ? await this.lock(tx, serverId, userId) : await this.owned(this.db, userId, serverId);
    const scope = { id, server_id: server.id, requested_by: server.user_id };
    const grant = await this.files.get(scope, 'upload') as UploadGrant | null;
    if (!grant) throw apiError(404, 'FILE_TRANSFER_EXPIRED', 'Phiên tải lên hết hạn hoặc không tồn tại.');
    return { scope, grant };
  }

  async uploadPart(userId: string, serverId: string, id: string, part: number) {
    const r2 = this.storage();
    return this.db.$transaction(async tx => {
      const { grant } = await this.uploadGrant(userId, serverId, id, tx);
      const remaining = grant.size - (part - 1) * transferPartBytes;
      if (!grant.uploadId || grant.taskId || part < 1 || remaining <= 0) {
        throw apiError(409, 'FILE_TRANSFER_PART_INVALID', 'Phần tải lên không hợp lệ.');
      }
      return { url: await r2.partURL(grant.key, grant.uploadId, part, Math.min(remaining, transferPartBytes)) };
    });
  }

  private lockUpload(scope: { id: string; server_id: string; requested_by: string }) {
    return this.db.$transaction(async tx => {
      if (!await this.lockServerRow(tx, scope.server_id, scope.requested_by)) throw missing();
      if (!await this.files.lockUpload(scope)) throw apiError(409, 'FILE_TRANSFER_BUSY', 'Phiên tải lên đang được xử lý.');
    });
  }

  async finishUpload(userId: string, serverId: string, id: string) {
    const r2 = this.storage();
    const { scope, grant: initial } = await this.uploadGrant(userId, serverId, id);
    if (initial.taskId) return { id: initial.taskId };
    await this.lockUpload(scope);
    const { grant } = await this.uploadGrant(userId, serverId, id);
    if (grant.taskId) return { id: grant.taskId };
    const readable = await r2.head(grant.key).catch((error: { $metadata?: { httpStatusCode?: number } }) => {
      if (error.$metadata?.httpStatusCode === 404) return null;
      throw transferUnavailable();
    });
    if (!readable && grant.uploadId) {
      const { Parts: parts = [], IsTruncated } = await r2.listParts(grant.key, grant.uploadId).catch(() => { throw transferUnavailable(); });
      if (IsTruncated || parts.length !== Math.ceil(grant.size / transferPartBytes) || parts.some((part, index) =>
        part.PartNumber !== index + 1 || !part.ETag || part.Size !== Math.min(transferPartBytes, grant.size - index * transferPartBytes))) {
        throw apiError(409, 'FILE_TRANSFER_INCOMPLETE', 'Phiên tải lên còn thiếu dữ liệu.');
      }
      await this.db.$transaction(async tx => {
        if (!await this.lockServerRow(tx, serverId, userId)) throw missing();
        await r2.complete(grant.key, grant.uploadId!, parts.map(part => ({ PartNumber: part.PartNumber!, ETag: part.ETag! })))
          .catch(() => { throw transferUnavailable(); });
      }, { timeout: 12_000 });
    }
    const info = readable ?? await r2.head(grant.key).catch(() => { throw transferUnavailable(); });
    if (info.ContentLength !== grant.size) throw apiError(409, 'FILE_CHECKSUM_MISMATCH', 'Kích thước tệp trên R2 không khớp.');
    const task = await this.enqueueFileTask(userId, serverId, { action: 'FILE_IMPORT_R2', input: {}, requestId: id }, {
      root: grant.root, path: grant.path, key: grant.key, size: grant.size, checksum: grant.checksum, conflict: grant.conflict,
    });
    await this.db.$transaction(async tx => {
      if (!await this.lockServerRow(tx, serverId, userId)) throw missing();
      await this.files.put(scope, 'upload', { ...grant, taskId: task.id });
      await this.files.releaseUpload(scope).catch(() => undefined);
    }, { timeout: 8000 });
    return { id: task.id };
  }

  async cancelUpload(userId: string, serverId: string, id: string) {
    const r2 = this.storage();
    const { scope } = await this.uploadGrant(userId, serverId, id);
    await this.lockUpload(scope);
    const { grant } = await this.uploadGrant(userId, serverId, id);
    if (grant.taskId || await this.db.agent_tasks.findUnique({ where: { server_id_idempotency_key: { server_id: serverId, idempotency_key: `file:${id}` } } })) {
      throw apiError(409, 'FILE_TRANSFER_BUSY', 'Agent đã được giao tác vụ ghi tệp.');
    }
    if (grant.uploadId) await r2.abort(grant.key, grant.uploadId).catch((error: { $metadata?: { httpStatusCode?: number } }) => {
      if (error.$metadata?.httpStatusCode !== 404) throw transferUnavailable();
    });
    await r2.delete(grant.key).catch(() => { throw transferUnavailable(); });
    await this.files.deleteUpload(scope);
    await this.files.releaseUpload(scope).catch(() => undefined);
    return { ok: true };
  }

  async beginDownload(userId: string, serverId: string, request: BeginDownloadDto) {
    this.storage();
    const input = checkedDownload(request.input);
    const filename = typeof input.path === 'string' ? input.path.split('/').at(-1)! : 'vpshub-download.zip';
    return this.enqueueFileTask(userId, serverId, { action: 'FILE_EXPORT_R2', input: {}, requestId: request.requestId },
      { ...input, key: r2Object(serverId.toLowerCase(), request.requestId), filename });
  }

  async fileTask(userId: string, serverId: string, taskId: string, docker = false) {
    const server = await this.owned(this.db, userId, serverId);
    const task = await this.db.agent_tasks.findFirst({ where: { id: taskId, server_id: serverId, requested_by: userId, action: { in: [...fileActions] } } });
    if (!task || dockerAction(task.action) !== docker) throw apiError(404, 'TASK_NOT_FOUND', 'Không tìm thấy thao tác tệp.');
    const progress = docker && task.started_at
      ? await this.files.get(task, 'progress').catch(() => null)
      : null;
    if (task.status !== 'SUCCESS') return { ...publicTask(task), result: null, ...(progress ?? {}) };
    const agent = server.status !== 'DISABLED' && task.agent_id && await this.db.agents.findFirst({
      where: { id: task.agent_id, server_id: serverId, status: 'ACTIVE', revoked_at: null }, select: { id: true },
    });
    if (!agent) throw apiError(409, 'AGENT_UNAVAILABLE', 'Máy chủ chưa có Agent hoạt động.');
    const result = await this.files.get(task, 'result');
    if (!result) throw apiError(410, 'FILE_RESULT_EXPIRED', 'Dữ liệu tạm đã hết hạn. Hãy mở lại tệp hoặc thư mục.');
    if (task.action === 'FILE_EXPORT_R2') {
      const input = await this.files.get(task, 'input');
      if (typeof input?.key !== 'string' || typeof input.filename !== 'string') throw transferUnavailable();
      const url = await this.storage().getURL(input.key, input.filename);
      return { ...publicTask(task), result: { ...result, url, filename: input.filename } };
    }
    return { ...publicTask(task), result, ...(progress ?? {}) };
  }

  async cancelQueuedArchive(userId: string, serverId: string, taskId: string, docker = false) {
    return this.db.$transaction(async tx => {
      const server = await this.lock(tx, serverId, userId);
      const task = await tx.agent_tasks.findFirst({ where: { id: taskId, server_id: serverId, requested_by: userId } });
      if (!task || !cancellableTask(task.action) || dockerAction(task.action) !== docker) throw apiError(404, 'TASK_NOT_FOUND', 'Không tìm thấy tác vụ tệp.');
      if (task.status === 'CANCELLED') return { ok: true };
      if (task.status === 'RUNNING' && task.lease_expires_at && task.lease_expires_at > new Date()) {
        await this.files.requestCancel(task);
        return { ok: true, pending: true };
      }
      const cancelled = await tx.agent_tasks.updateMany({ where: { id: taskId, status: 'PENDING', started_at: null },
        data: { status: 'CANCELLED', completed_at: new Date() } });
      if (!cancelled.count) throw apiError(409, 'FILE_ARCHIVE_ALREADY_CLAIMED', 'Agent đã nhận tác vụ hoặc tác vụ đã kết thúc.');
      await this.audit(tx, server, docker ? 'DOCKER_TASK_CANCELLED' : 'FILE_ARCHIVE_CANCELLED', 'USER', taskId, taskId);
      return { ok: true };
    });
  }

  async fileControl(identity: AgentIdentity, id: string, leaseToken: string, progress?: unknown[]) {
    return this.db.$transaction(async tx => {
      await this.current(tx, identity);
      const task = await tx.agent_tasks.findFirst({ where: { id, server_id: identity.server_id, agent_id: identity.id,
        lease_token: leaseToken, status: 'RUNNING', lease_expires_at: { gt: new Date() } } });
      if (!task || !cancellableTask(task.action) || progress !== undefined && !dockerAction(task.action)) throw invalidLease();
      if (progress !== undefined) await this.files.put(task, 'progress', { progress: checkedDockerProgress(progress) });
      return { cancel: await this.files.isCancellationRequested(task) };
    }, { timeout: 8000 });
  }

  async fileResult(identity: AgentIdentity, id: string, input: FileResultDto) {
    const cleanup = await this.db.$transaction(async tx => {
      const { server, agent } = await this.current(tx, identity);
      const task = await tx.agent_tasks.findFirst({ where: { id, server_id: server.id, agent_id: agent.id } });
      const now = new Date();
      if (!task || !fileAction(task.action) || task.lease_token !== input.leaseToken) throw invalidLease();
      const result = checkedFileResult(task.action, input);
      if (task.completed_at && task.status === input.status && task.error_message === (input.errorCode ?? null)) return undefined;
      if (task.status !== 'RUNNING' || !task.lease_expires_at || task.lease_expires_at <= now) throw invalidLease();
      if (result) await this.files.put(task, 'result', result);
      await tx.agent_tasks.update({ where: { id }, data: { status: input.status, completed_at: now,
        lease_expires_at: null, error_message: input.errorCode ?? null } });
      await this.audit(tx, server, `${task.action}_FINISHED`, 'AGENT', id, id, result ? 'SUCCESS' : 'FAILED');
      return task.action === 'FILE_IMPORT_R2' ? task : undefined;
    }, { timeout: 8000 });
    if (cleanup && this.r2) {
      try {
        const data = await this.files.get(cleanup, 'input');
        if (typeof data?.key === 'string') await this.r2.delete(data.key);
      } catch { /* Bucket lifecycle handles any object that could not be removed here. */ }
    }
    return { ok: true };
  }

  private async expirePending(tx: Tx, serverId: string, agentId: string, now: Date) {
    await tx.agent_tasks.updateMany({ where: { server_id: serverId, agent_id: agentId, status: 'PENDING',
      action: { in: allActions }, created_at: { lte: new Date(now.getTime() - queueLifetimeMs) } },
      data: { status: 'TIMEOUT', error_message: 'TASK_QUEUE_EXPIRED', completed_at: now } });
  }

  private async queueTask(tx: Tx, server: servers, agentId: string, action: Action, actor: 'USER' | 'AGENT') {
    const now = new Date();
    await this.expirePending(tx, server.id, agentId, now);
    await tx.agent_tasks.updateMany({ where: { server_id: server.id, agent_id: agentId, action, status: 'RUNNING',
      lease_expires_at: { lte: now }, created_at: { lte: new Date(now.getTime() - queueLifetimeMs) } },
      data: { status: 'TIMEOUT', error_message: 'TASK_TIMEOUT', completed_at: now, lease_token: null, lease_expires_at: null } });
    const existing = await tx.agent_tasks.findFirst({ where: { server_id: server.id, agent_id: agentId, action, status: { in: openTasks } } });
    if (existing) return { task: existing, created: false };
    const task = await tx.agent_tasks.create({ data: { server_id: server.id, requested_by: server.user_id,
      action, agent_id: agentId, max_attempts: 2, timeout_seconds: taskTimeout(action) } });
    await this.audit(tx, server, 'AGENT_TASK_QUEUED', actor, task.id, task.id);
    return { task, created: true };
  }

  async tasks(userId: string, id: string, query: TaskPageDto) {
    await this.owned(this.db, userId, id);
    const stalePending = { status: 'PENDING', action: { in: allActions },
      created_at: { lte: new Date(Date.now() - queueLifetimeMs) } };
    const where: Prisma.agent_tasksWhereInput = { server_id: id, action: query.action,
      ...(query.status === 'TIMEOUT' ? { OR: [{ status: 'TIMEOUT' }, stalePending] }
        : { status: query.status, NOT: query.status === 'PENDING' ? stalePending : undefined }) };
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

  async snapshots(userId: string, id: string) {
    await this.owned(this.db, userId, id);
    const rows = await this.db.$queryRaw<Pick<agent_tasks, 'id' | 'action' | 'result' | 'status' | 'started_at' | 'completed_at'>[]>`
      SELECT DISTINCT ON (action) id, action, result, status, started_at, completed_at
      FROM ${this.tasksTable}
      WHERE server_id = ${id}::uuid AND action IN (${Prisma.join(actions)}) AND status = 'SUCCESS' AND result IS NOT NULL
      ORDER BY action, completed_at DESC NULLS LAST, id DESC`;
    const byAction = new Map(rows.map(row => [row.action, row]));
    const now = Date.now();
    return Object.fromEntries(actions.map(action => {
      const row = byAction.get(action);
      if (!row) return [action, null];
      const reported = row.result && typeof row.result === 'object' && !Array.isArray(row.result) ? row.result.collectedAt : null;
      const reportedAt = typeof reported === 'string' ? new Date(reported) : null;
      const agentTime = reportedAt && row.started_at && row.completed_at &&
        reportedAt.getTime() >= row.started_at.getTime() - 120_000 && reportedAt <= row.completed_at ? reportedAt : null;
      const collectedAt = agentTime ?? row.started_at ?? row.completed_at;
      return [action, { taskId: row.id, status: row.status, collectedAt, receivedAt: row.completed_at,
        stale: !collectedAt || now - collectedAt.getTime() >= snapshotFreshMs[action], staleAfterSeconds: snapshotFreshMs[action] / 1000,
        collectedAtSource: agentTime ? 'AGENT' : row.started_at ? 'TASK_STARTED' : row.completed_at ? 'BACKEND_RECEIVED' : null, result: row.result }];
    }));
  }

  async register(input: RegisterAgentDto) {
    const candidate = await this.db.agent_registration_tokens.findUnique({
      where: { token_hash: hashToken(input.registrationToken) }, select: { id: true, server_id: true },
    });
    if (!candidate) throw invalidToken();
    const registered = await this.db.$transaction(async (tx) => {
      const server = await this.lock(tx, candidate.server_id, undefined, invalidToken);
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
    await this.signalAgent(registered.serverId, hashToken(registered.credential));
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

  private lastPermissions(db: Tx, serverId: string, agentId: string) {
    return db.auditLog.findFirst({ where: { server_id: serverId, action: permissionsAction, actor_type: 'AGENT', resource_id: agentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { details: true } });
  }

  async startup(hash: string, version?: string, permissions?: AgentPermissionsDto) {
    const identity = await this.authenticateHash(hash);
    const queued = await this.db.$transaction(async (tx) => {
      const { server, agent } = await this.current(tx, identity, hash);
      const now = new Date();
      await this.touch(tx, server, agent, now, version);
      const previous = await this.lastPermissions(tx, server.id, agent.id);
      const details = { version: version ?? agent.version, permissions: permissions ? {
        mode: permissions.mode, user: permissions.user, uid: permissions.uid, filesystem: permissions.filesystem,
      } : null };
      if ((permissions || previous) && !isDeepStrictEqual(previous?.details, details)) {
        await tx.auditLog.create({ data: { server_id: server.id, actor_type: 'AGENT', action: permissionsAction,
          resource_type: 'SERVER', resource_id: agent.id, status: 'SUCCESS', details } });
      }
      return this.queueTask(tx, server, agent.id, 'SYSTEM_INFO', 'AGENT');
    });
    if (queued.created) await this.signalAgent(identity.server_id, hash);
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
      const comparison = compareVersions(version ?? '', '0.2.1');
      if (comparison === null || comparison < 0) {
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
      const cutoff = new Date(now.getTime() - queueLifetimeMs);
      await this.expirePending(tx, server.id, agent.id, now);
      const expired = await tx.agent_tasks.findMany({ where: { ...scope, status: 'RUNNING', lease_expires_at: { lte: now } },
        select: { id: true, action: true, attempt_count: true, max_attempts: true, created_at: true } });
      const exhausted = expired.filter((row) => fileAction(row.action) || !supportedAction(row.action) || row.attempt_count >= row.max_attempts || row.created_at <= cutoff);
      for (const error_message of ['TASK_TIMEOUT', 'FILE_WRITE_OUTCOME_UNKNOWN', 'DOCKER_OUTCOME_UNKNOWN']) {
        const ids = exhausted.filter(row => (row.action === 'DOCKER_WRITE' ? 'DOCKER_OUTCOME_UNKNOWN'
          : writeActions.includes(row.action) ? 'FILE_WRITE_OUTCOME_UNKNOWN' : 'TASK_TIMEOUT') === error_message).map(row => row.id);
        if (ids.length) await tx.agent_tasks.updateMany({ where: { id: { in: ids } },
          data: { status: 'TIMEOUT', completed_at: now, error_message, lease_token: null, lease_expires_at: null } });
      }
      const running = await tx.agent_tasks.findFirst({ where: { ...scope, status: 'RUNNING', lease_expires_at: { gt: now } },
        select: { id: true } });
      if (running) return { task: null, pollIntervalSeconds: 5, busy: true };
      const next = await tx.agent_tasks.findFirst({ where: {
        ...scope, action: { in: [...actions, ...fileActionsFor(version ?? agent.version)] },
        OR: [{ status: 'PENDING' }, { status: 'RUNNING', lease_expires_at: { lte: now } }],
      }, orderBy: [{ priority: 'desc' }, { created_at: 'asc' }, { id: 'asc' }] });
      if (!next) return { task: null, pollIntervalSeconds: agent.poll_interval, busy: false };
      let payload = next.payload;
      if (fileAction(next.action)) {
        const cached = await this.files.get(next, 'input').catch(() => null);
        if (!cached) {
          await tx.agent_tasks.update({ where: { id: next.id }, data: { status: 'FAILED', completed_at: now, error_message: 'FILE_INPUT_UNAVAILABLE' } });
          return { task: null, pollIntervalSeconds: 5, busy: true };
        }
        if (transferAction(next.action)) {
          const { key, filename: _filename, ...input } = cached;
          if (typeof key !== 'string' || !this.r2) throw transferUnavailable();
          const url = next.action === 'FILE_IMPORT_R2' ? await this.r2.getURL(key, undefined, 1200) : await this.r2.exportURL(key);
          payload = { ...input, url } as Prisma.JsonObject;
        } else payload = cached as Prisma.JsonObject;
      }
      if (!syncIdle && (!version || version === agent.version)) await this.touch(tx, server, agent, now);
      const leaseToken = randomUUID();
      const deadline = new Date(now.getTime() + (next.timeout_seconds + 30) * 1000);
      await tx.agent_tasks.update({ where: { id: next.id }, data: {
        status: 'RUNNING', lease_token: leaseToken, lease_expires_at: deadline, started_at: now, attempt_count: { increment: 1 },
      } });
      return { task: { id: next.id, action: next.action, payload, timeoutSeconds: next.timeout_seconds,
        leaseToken, leaseExpiresAt: deadline }, pollIntervalSeconds: 5, busy: true };
    }, { timeout: 8000 });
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
        const text = (key: string) => typeof result[key] === 'string' ? result[key] : null;
        await tx.servers.update({ where: { id: server.id }, data: {
          hostname: text('hostname'), os_name: text('osName'), os_version: text('osVersion'),
          architecture: text('architecture'), kernel_version: text('kernel'), cpu_model: text('cpuModel'),
          cpu_cores: Number(result.cpuCores), total_ram_bytes: typeof result.totalRamBytes === 'number' ? BigInt(result.totalRamBytes) : null,
          public_ip: [result.publicIpv4, result.publicIpv6, result.ipAddress].find(publicAddress) ?? null,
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
      if (result) {
        await tx.$executeRaw`
          UPDATE ${this.tasksTable} SET result = NULL
          WHERE id IN (SELECT id FROM ${this.tasksTable} WHERE server_id = ${server.id}::uuid
            AND action = ${task.action} AND status = 'SUCCESS' AND result IS NOT NULL
            ORDER BY completed_at DESC NULLS LAST, id DESC OFFSET 10)`;
      }
      await this.audit(tx, server, 'AGENT_TASK_FINISHED', 'AGENT', task.id, task.id,
        input.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED');
      return { ok: true };
    });
  }
}
