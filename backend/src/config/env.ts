import { isIP } from 'node:net';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function integer(name: string, fallback: number, max: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Error(`Invalid environment variable ${name}`);
  }
  return value;
}

function flag(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  if (value !== 'true' && value !== 'false') throw new Error(`Invalid environment variable ${name}`);
  return value === 'true';
}

function url(name: string, value: string, protocols: string[]): URL {
  try {
    const parsed = new URL(value);
    if (protocols.includes(parsed.protocol) && parsed.hostname) return parsed;
  } catch {
    // Keep configuration values out of startup diagnostics.
  }
  throw new Error(`Invalid environment variable ${name}`);
}

export function readEnv() {
  const mode = process.env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(mode)) throw new Error('Invalid NODE_ENV');
  const production = mode === 'production';
  const databaseUrl = required('DATABASE_URL');
  const parsedDatabase = url('DATABASE_URL', databaseUrl, ['postgres:', 'postgresql:']);
  const databaseSchema = parsedDatabase.searchParams.get('schema') ?? 'public';
  if (!/^[a-z_][a-z_0-9]*$/.test(databaseSchema)) throw new Error('Invalid database schema name');
  if (process.env.DIRECT_URL) url('DIRECT_URL', process.env.DIRECT_URL, ['postgres:', 'postgresql:']);
  const jwtSecret = required('JWT_ACCESS_SECRET');
  if (Buffer.byteLength(jwtSecret) < 32 || new Set(jwtSecret).size < 12) {
    throw new Error('JWT_ACCESS_SECRET must be a randomly generated secret of at least 32 bytes');
  }
  const ttl = /^(\d+)([smh])$/.exec(process.env.JWT_ACCESS_EXPIRES_IN ?? '15m');
  const accessSeconds = ttl ? Number(ttl[1]) * ({ s: 1, m: 60, h: 3600 }[ttl[2]] ?? 0) : 0;
  if (!Number.isSafeInteger(accessSeconds) || accessSeconds < 1 || accessSeconds > 3600) {
    throw new Error('Invalid JWT_ACCESS_EXPIRES_IN');
  }
  const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5175';
  const origins = Array.from(new Set([frontendUrl, ...(process.env.CORS_ORIGINS ?? '').split(',')]
    .map((value) => value.trim()).filter(Boolean).map((value) => {
      const parsed = url('FRONTEND_URL/CORS_ORIGINS', value, production ? ['https:'] : ['https:', 'http:']);
      if (parsed.origin !== value) throw new Error('CORS entries must be exact origins');
      return parsed.origin;
    })));
  const sameSite = process.env.COOKIE_SAME_SITE ?? 'lax';
  if (sameSite !== 'lax' && sameSite !== 'strict' && sameSite !== 'none') {
    throw new Error('Invalid COOKIE_SAME_SITE');
  }
  const secureCookie = production || origins.every((origin) => origin.startsWith('https:'));
  if (sameSite === 'none' && !secureCookie) throw new Error('SameSite=None requires HTTPS');
  const redisUrl = process.env.REDIS_REST_URL;
  const redisToken = process.env.REDIS_REST_TOKEN;
  if (Boolean(redisUrl) !== Boolean(redisToken) || (production && !redisUrl)) {
    throw new Error('Set REDIS_REST_URL and REDIS_REST_TOKEN together for shared rate limiting');
  }
  if (redisUrl) {
    const redis = url('REDIS_REST_URL', redisUrl, mode === 'test' ? ['https:', 'http:'] : ['https:']);
    if (redis.protocol === 'http:' && redis.hostname !== '127.0.0.1') throw new Error('Insecure Redis URL');
  }
  const requestedTransport = process.env.AGENT_TRANSPORT ?? 'auto';
  if (!['auto', 'redis', 'postgres', 'mqtt'].includes(requestedTransport) || (requestedTransport === 'redis' && !redisUrl)) {
    throw new Error('Invalid AGENT_TRANSPORT');
  }
  const mqttTopicPrefix = process.env.MQTT_TOPIC_PREFIX ?? 'vpshub/v1/local';
  const mqttKeepalive = integer('MQTT_KEEPALIVE_SECONDS', 60, 300);
  const mqttReconcile = integer('MQTT_RECONCILE_SECONDS', 1800, 86400);
  const mqttFallback = integer('MQTT_FALLBACK_SECONDS', 120, 1800);
  const mqttApiKey = process.env.MQTT_API_KEY;
  const mqttApiSecret = process.env.MQTT_API_SECRET;
  const mqttBrokerUrl = process.env.MQTT_BROKER_URL;
  const mqttApiUrl = process.env.MQTT_API_BASE_URL?.replace(/\/$/, '');
  const isServerlessUrl = (value?: string) => Boolean(value && URL.canParse(value) &&
    new URL(value).hostname.replace(/\.$/, '').endsWith('.emqxsl.com'));
  const serverless = requestedTransport === 'mqtt' && [mqttApiUrl, mqttBrokerUrl].some(isServerlessUrl);
  const mqttServerlessSingleOwner = flag('MQTT_SERVERLESS_SINGLE_OWNER', false) && serverless;
  const mqttServerlessFallback = serverless && !mqttServerlessSingleOwner;
  const fallbackTransport = redisUrl ? 'redis' : 'postgres';
  const agentTransport = mqttServerlessFallback ? fallbackTransport : requestedTransport;
  if (agentTransport === 'mqtt') {
    const api = url('MQTT_API_BASE_URL', required('MQTT_API_BASE_URL'), mode === 'test' ? ['http:', 'https:'] : ['https:']);
    const broker = url('MQTT_BROKER_URL', required('MQTT_BROKER_URL'), ['tls:', 'ssl:']);
    if ((mqttServerlessSingleOwner && (!isServerlessUrl(mqttApiUrl) || !isServerlessUrl(mqttBrokerUrl) ||
        api.hostname !== broker.hostname)) ||
      api.username || api.password || api.search || api.hash || api.pathname.replace(/\/$/, '') !== '/api/v5' ||
      (api.protocol === 'http:' && api.hostname !== '127.0.0.1') || broker.username || broker.password ||
      broker.search || broker.hash || (broker.pathname && broker.pathname !== '/') || !broker.port ||
      !/^vpshub\/v1\/[a-z0-9-]{1,32}$/.test(mqttTopicPrefix) || !mqttApiKey || !mqttApiSecret ||
      mqttApiKey.includes(':') || mqttKeepalive < 15 || mqttReconcile < (mode === 'test' ? 2 : 300) ||
      mqttFallback < (mode === 'test' ? 2 : 60)) throw new Error('Invalid MQTT configuration');
  }
  const agentIdleSeconds = integer('AGENT_IDLE_POLL_SECONDS', 240, 600);
  if (agentIdleSeconds < 15) throw new Error('AGENT_IDLE_POLL_SECONDS must be at least 15');
  const agentAuthCacheSeconds = integer('AGENT_AUTH_CACHE_SECONDS', 1800, 3600);
  const agentReconcileSeconds = integer('AGENT_RECONCILE_SECONDS', 900, 1800);
  if (mode !== 'test' && (agentReconcileSeconds < 60 || agentAuthCacheSeconds < agentReconcileSeconds)) {
    throw new Error('Invalid Agent cache or reconciliation interval');
  }
  const namespace = process.env.RATE_LIMIT_NAMESPACE ?? 'vpshub';
  if (!/^[a-zA-Z0-9:_-]{1,64}$/.test(namespace)) throw new Error('Invalid RATE_LIMIT_NAMESPACE');
  const agentInstallScript = process.env.AGENT_INSTALL_SCRIPT_URL || 'https://vps.huuha.tech/install.sh';
  const script = url('AGENT_INSTALL_SCRIPT_URL', agentInstallScript, ['https:', 'http:']);
  if (script.username || script.password || script.search || script.hash ||
    (script.protocol === 'http:' && (production || !['localhost', '127.0.0.1'].includes(script.hostname))) ||
    !/^https?:\/\/[a-zA-Z0-9.:_%/~+-]+$/.test(agentInstallScript)) {
    throw new Error('Invalid AGENT_INSTALL_SCRIPT_URL');
  }
  const agentReleaseVersion = process.env.AGENT_RELEASE_VERSION || undefined;
  if (agentReleaseVersion && !/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(agentReleaseVersion)) {
    throw new Error('Invalid AGENT_RELEASE_VERSION');
  }
  const agentReleaseRepository = process.env.AGENT_RELEASE_REPOSITORY || 'huuha2k4/vps_hub';
  if (!/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(agentReleaseRepository) || agentReleaseRepository.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('Invalid AGENT_RELEASE_REPOSITORY');
  }
  const agentReleasePublicKey = process.env.AGENT_RELEASE_PUBLIC_KEY?.replace(/\\n/g, '\n') || undefined;
  const agentPollSeconds = integer('AGENT_POLL_INTERVAL_SECONDS', 360, 600);
  if (agentPollSeconds < 5) throw new Error('AGENT_POLL_INTERVAL_SECONDS must be at least 5');
  const trustProxy = (process.env.TRUST_PROXY_CIDRS ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  for (const entry of trustProxy) {
    const [address, prefix, extra] = entry.split('/');
    const family = isIP(address);
    if (!family || extra !== undefined || (prefix !== undefined &&
      (!/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > (family === 4 ? 32 : 128)))) {
      throw new Error('Invalid TRUST_PROXY_CIDRS');
    }
  }
  const allowRegistration = flag('ALLOW_REGISTRATION', !production);
  return {
    host: process.env.HOST ?? '0.0.0.0', port: integer('PORT', 3002, 65535),
    databaseUrl, databaseSchema, databasePoolMax: integer('DATABASE_POOL_MAX', 5, 50),
    agentInstallScript, agentReleaseVersion, agentReleaseRepository, agentReleasePublicKey, agentPollSeconds,
    agentTransport, agentIdleSeconds, agentAuthCacheSeconds, agentReconcileSeconds,
    mqttTopicPrefix, mqttKeepalive, mqttReconcile, mqttFallback, mqttApiKey, mqttApiSecret, mqttBrokerUrl, mqttApiUrl,
    mqttServerlessFallback, mqttServerlessSingleOwner,
    jwtSecret, accessSeconds, refreshDays: integer('REFRESH_TOKEN_EXPIRES_DAYS', 30, 365),
    registration: !production && allowRegistration, origins, sameSite, secureCookie,
    redisUrl, redisToken, namespace, trustProxy, swagger: flag('SWAGGER_ENABLED', !production),
  } as const;
}

export const ENV = Symbol('ENV');
export type Env = ReturnType<typeof readEnv>;
