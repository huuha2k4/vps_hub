const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes, createHash } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { resolve } = require('node:path');
const { promisify } = require('node:util');
const { before, after, test } = require('node:test');
const { Client } = require('pg');

const exec = promisify(execFile);
const { createApplication } = require('../dist/src/bootstrap/application.js');
const { Database } = require('../dist/src/database/database.module.js');
const { JwtService } = require('@nestjs/jwt');
const { checkMqtt } = require('./mqtt-fixture.cjs');
const { checkCloudMqtt } = require('./mqtt-cloud-single-owner.cjs');
const { checkPagination } = require('./pagination-fixture.cjs');
const { fileManagerFixture } = require('./file-manager-fixture.cjs');
const { testDeletedServerCleanup } = require('./deleted-server-cleanup-fixture.cjs');

const origin = 'http://localhost:5175';
const cloudKeys = ['REDIS_REST_URL', 'REDIS_REST_TOKEN', 'MQTT_BROKER_URL', 'MQTT_API_BASE_URL', 'MQTT_API_KEY', 'MQTT_API_SECRET'];
const cloud = Object.fromEntries(cloudKeys.map(key => [key, process.env[key]]));
const password = 'correct test password';
const newPassword = 'replacement test password';
const identity = (name, email = `${name}@example.test`) => ({
  username: name, email, fullName: `Account ${name}`, password, confirmPassword: password,
});
let owner, databaseName, runtime, app, db, base, standalone, functionServer;
let alice, bob, blocked, flow, profile;
let created = false;

async function call(path, { method = 'GET', body, access, cookie, csrf = true, requestOrigin = origin, at = base } = {}) {
  const headers = { Origin: requestOrigin };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrf) headers['X-CSRF-Protection'] = '1';
  if (access) headers.Authorization = `Bearer ${access}`;
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${at}/api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json();
  assert.equal(payload.success, response.ok);
  const setCookie = response.headers.get('set-cookie');
  return { status: response.status, data: payload.data, error: payload.error,
    cookie: setCookie?.split(';')[0], headers: response.headers };
}

const register = (body, at) => call('/auth/register', { method: 'POST', body, at });
const login = (identifier, candidate = password) => call('/auth/login', { method: 'POST', body: { identifier, password: candidate } });
const refresh = (cookie) => call('/auth/refresh', { method: 'POST', cookie });
const me = (access) => call('/auth/me', { access });
const sessions = (access) => call('/auth/sessions', { access });

test('MQTT TLS, broker isolation, wake delivery and recovery against PostgreSQL', {
  skip: process.env.VPSHUB_MQTT_E2E !== '1',
  timeout: 180_000 + Number(process.env.VPSHUB_MQTT_IDLE_SECONDS ?? 30) * 1000
    + (process.env.VPSHUB_MQTT_DUAL_OUTAGE === '1' ? 1_000_000 : 0),
}, () => checkMqtt({ createApplication, call, listen, db: () => db, password }));

test('EMQX Cloud single-owner protects task authority and coalesces valid wakes', {
  skip: process.env.VPSHUB_MQTT_SINGLE_OWNER_E2E !== '1', timeout: 120_000,
}, () => checkCloudMqtt({ createApplication, call, identity, password, cloud }));

test('Cloud Serverless falls back to real Upstash for Agent enrollment, lease and revocation', {
  skip: process.env.VPSHUB_UPSTASH_E2E !== '1', timeout: 30_000,
}, async () => {
  for (const [key, suffix, protocols] of [['REDIS_REST_URL', '.upstash.io', ['https:']],
    ['MQTT_BROKER_URL', '.emqxsl.com', ['ssl:', 'tls:']], ['MQTT_API_BASE_URL', '.emqxsl.com', ['https:']]]) {
    const parsed = new URL(cloud[key]);
    assert.ok(parsed.hostname.endsWith(suffix) && protocols.includes(parsed.protocol) &&
      !parsed.username && !parsed.password && !parsed.search && !parsed.hash, 'Unexpected test service: ' + key);
  }
  assert.ok(cloud.REDIS_REST_TOKEN, 'Upstash test credentials are missing');
  const suffix = randomBytes(5).toString('hex');
  const variables = { ...cloud, AGENT_TRANSPORT: 'mqtt', MQTT_SERVERLESS_SINGLE_OWNER: 'false',
    RATE_LIMIT_NAMESPACE: 'vpshub:cloud-test:' + suffix };
  const prior = Object.fromEntries(Object.keys(variables).map(key => [key, process.env[key]]));
  let cloudApp;
  try {
    Object.assign(process.env, variables);
    const result = await createApplication('standalone');
    cloudApp = result.app;
    assert.equal(result.env.agentTransport, 'redis');
    await cloudApp.listen(0, '127.0.0.1');
    const at = await cloudApp.getUrl();
    const owner = 'cloud-test-' + suffix;
    assert.equal((await register(identity(owner), at)).status, 201);
    const login = await call('/auth/login', { at, method: 'POST', body: { identifier: owner, password } });
    assert.equal(login.status, 200);
    const access = login.data.accessToken;
    const created = await call('/servers', { at, access, method: 'POST', body: { name: 'Upstash test' } });
    assert.equal(created.status, 201);
    const path = '/servers/' + created.data.server.id;
    const enrolled = await call('/agent/register', { at, method: 'POST', body: {
      registrationToken: created.data.enrollment.registrationToken, version: '0.2.0',
    } });
    assert.equal(enrolled.status, 201);
    const agent = (route, body) => call('/agent' + route, { at, method: 'POST', access: enrolled.data.credential, body });
    assert.equal((await agent('/mqtt-credentials')).status, 404);
    const first = await agent('/tasks/poll', { version: '0.2.0' });
    assert.equal(first.data.task.action, 'SYSTEM_INFO');
    assert.equal((await agent('/tasks/' + first.data.task.id + '/result', {
      leaseToken: first.data.task.leaseToken, status: 'FAILED', errorCode: 'COLLECTION_FAILED',
    })).status, 200);
    assert.equal((await call(path + '/refresh', { at, access, method: 'POST', body: { action: 'GET_METRICS' } })).status, 202);
    const pending = await agent('/tasks/poll', { version: '0.2.0' });
    assert.equal(pending.data.task.action, 'GET_METRICS');
    assert.equal((await call(path + '/agent/revoke', { at, access, method: 'POST' })).status, 200);
    assert.equal((await agent('/tasks/poll', { version: '0.2.0' })).status, 401);
  } finally {
    if (cloudApp) await cloudApp.close();
    for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

test('File Manager isolates ownership, leases and short-lived results using PostgreSQL and Redis', {
  skip: process.env.VPSHUB_FILE_E2E !== '1', timeout: process.env.VPSHUB_FILE_R2_E2E === '1' || process.env.VPSHUB_COMPOSE_R2 === '1' ? 360_000 : 160_000,
}, () => fileManagerFixture({ createApplication, call, listen, Database, identity, password }));

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

before(async () => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://hacore_test@127.0.0.1:55437/postgres');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
    || url.pathname !== '/postgres' || !url.port || !url.username || url.search) {
    throw new Error('Test database must be a dedicated, local PostgreSQL instance on 127.0.0.1.');
  }
  owner = new Client({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  await owner.connect();
  const { rows: [{ version }] } = await owner.query('SELECT current_setting(\'server_version_num\')::int AS version');
  assert.equal(Math.floor(version / 10000), 17);
  databaseName = `hacore_test_${randomBytes(6).toString('hex')}`;
  await owner.query(`CREATE DATABASE ${databaseName}`);
  created = true;
  url.pathname = `/${databaseName}`;
  const fixture = new Client({ connectionString: url.href });
  await fixture.connect();
  try {
    await fixture.query(await readFile(resolve(__dirname, '../prisma/migrations/0_baseline/migration.sql'), 'utf8'));
  } finally {
    await fixture.end();
  }

  for (const key of ['REDIS_REST_URL', 'REDIS_REST_TOKEN', 'TRUST_PROXY_CIDRS', 'VERCEL']) delete process.env[key];
  Object.assign(process.env, {
    NODE_ENV: 'test', DATABASE_URL: url.href, DIRECT_URL: url.href,
    AGENT_TRANSPORT: 'postgres',
    JWT_ACCESS_SECRET: randomBytes(40).toString('base64url'), JWT_ACCESS_EXPIRES_IN: '15m',
    REFRESH_TOKEN_EXPIRES_DAYS: '30', ALLOW_REGISTRATION: 'true', SWAGGER_ENABLED: 'true',
    FRONTEND_URL: origin, CORS_ORIGINS: origin, COOKIE_SAME_SITE: 'lax',
  });
  runtime = process.env;
  ({ app } = await createApplication('standalone'));
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  db = app.get(Database);
});

after(async () => {
  if (standalone && standalone.exitCode === null && standalone.signalCode === null) {
    standalone.kill();
    await once(standalone, 'exit');
  }
  if (functionServer?.listening) await new Promise((done) => functionServer.close(done));
  if (app) await app.close();
  if (owner) {
    try {
      if (created) await owner.query(`DROP DATABASE ${databaseName} WITH (FORCE)`);
    } finally {
      await owner.end();
    }
  }
});

test('register normalizes identity, stores a hash, and assigns USER', async () => {
  const result = await register({ ...identity('alice'), username: '  ALICE ', email: ' ALICE@EXAMPLE.TEST ' });
  assert.equal(result.status, 201);
  alice = result.data;
  assert.equal(alice.username, 'alice');
  assert.equal(alice.email, 'alice@example.test');
  assert.equal(alice.role, 'USER');
  assert.equal(alice.lastLoginAt, null);
  assert.equal(result.cookie, undefined);
  assert.equal(alice.passwordHash, undefined);
  assert.match((await db.user.findUnique({ where: { id: alice.id } })).passwordHash, /^scrypt-v1\$/);
});

test('rejects duplicate email regardless of case', async () => {
  const result = await register(identity('different', 'ALICE@EXAMPLE.TEST'));
  assert.equal(result.status, 409);
  assert.equal(result.error.code, 'ACCOUNT_EXISTS');
});

test('rejects duplicate username regardless of case', async () => {
  assert.equal((await register(identity('ALICE', 'different@example.test'))).status, 409);
});

test('concurrent duplicate registration commits exactly one account', async () => {
  const results = await Promise.all([register(identity('bob')), register(identity('bob'))]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  bob = results.find(({ status }) => status === 201).data;
});

test('public registration can be disabled', async () => {
  process.env.ALLOW_REGISTRATION = 'false';
  let off;
  try {
    ({ app: off } = await createApplication('standalone'));
    await off.listen(0, '127.0.0.1');
    const result = await register(identity('disabled'), await off.getUrl());
    assert.equal(result.status, 403);
    assert.equal(result.error.code, 'REGISTRATION_DISABLED');
  } finally {
    process.env.ALLOW_REGISTRATION = 'true';
    if (off) await off.close();
  }
});

test('rejects self-assignment of ADMIN', async () => {
  const result = await register({ ...identity('escalation'), role: 'ADMIN' });
  assert.equal(result.status, 400);
  assert.equal(await db.user.count({ where: { username: 'escalation' } }), 0);
});

test('logs in by email and sets a persistent HttpOnly cookie', async () => {
  const result = await login(' ALICE@EXAMPLE.TEST ');
  assert.equal(result.status, 200);
  assert.equal(result.data.user.id, alice.id);
  assert.ok(result.data.user.lastLoginAt);
  assert.equal(result.data.tokenType, 'Bearer');
  assert.equal(result.data.expiresIn, 900);
  assert.equal(result.data.refreshToken, undefined);
  const header = result.headers.get('set-cookie');
  assert.match(header, /HttpOnly/);
  assert.match(header, /Path=\/api\/auth/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Max-Age=2592000/);
  const raw = result.cookie.split('=')[1];
  const session = await db.refreshToken.findUnique({ where: { tokenHash: createHash('sha256').update(raw).digest('hex') } });
  assert.ok(session);
  assert.equal((await me(result.data.accessToken)).status, 200);
});

test('logs in by username', async () => {
  flow = await login(' BoB ');
  assert.equal(flow.status, 200);
  assert.equal(flow.data.user.id, bob.id);
});

test('rejects an incorrect password', async () => {
  const result = await login('alice', 'incorrect password');
  assert.equal(result.status, 401);
  assert.equal(result.error.code, 'INVALID_CREDENTIALS');
  assert.equal(result.cookie, undefined);
});

test('rejects a locked account', async () => {
  blocked = (await register(identity('blocked'))).data;
  await db.user.update({ where: { id: blocked.id }, data: { status: 'LOCKED' } });
  assert.equal((await login('blocked')).error.code, 'INVALID_CREDENTIALS');
});

test('rejects expired access even if refresh session is valid', async () => {
  const jwt = app.get(JwtService);
  const decoded = jwt.decode(flow.data.accessToken);
  const expired = await jwt.signAsync({ sub: decoded.sub, sid: decoded.sid, role: decoded.role }, { expiresIn: -1 });
  const result = await me(expired);
  assert.equal(result.status, 401);
  assert.equal(result.error.code, 'INVALID_ACCESS_TOKEN');
});

test('rotates refresh token and revokes the predecessor', async () => {
  const rotated = await refresh(flow.cookie);
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.cookie, flow.cookie);
  assert.equal((await me(flow.data.accessToken)).status, 401);
  assert.equal((await me(rotated.data.accessToken)).status, 200);
  assert.equal((await refresh(flow.cookie)).error.code, 'INVALID_REFRESH_TOKEN');
  flow = rotated;
});

test('rejects expired refresh tokens', async () => {
  const logged = await login('alice');
  const jwt = app.get(JwtService);
  const { sid } = jwt.decode(logged.data.accessToken);
  const now = Date.now();
  await db.refreshToken.update({
    where: { id: sid }, data: { createdAt: new Date(now - 2000), expiresAt: new Date(now - 1000) },
  });
  assert.equal((await refresh(logged.cookie)).error.code, 'INVALID_REFRESH_TOKEN');
});

test('concurrent refresh has one winner and leaves its cookie valid', async () => {
  const results = await Promise.all([refresh(flow.cookie), refresh(flow.cookie)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 401]);
  assert.equal(results.find(({ status }) => status === 401).cookie, undefined);
  flow = results.find(({ status }) => status === 200);
  assert.equal((await me(flow.data.accessToken)).status, 200);
});

test('logout revokes current device, clears cookie, and prevents refresh', async () => {
  const other = await login('bob');
  const result = await call('/auth/logout', { method: 'POST', cookie: flow.cookie });
  assert.equal(result.status, 200);
  assert.equal(result.cookie, 'hacore_refresh=');
  assert.equal((await refresh(flow.cookie)).error.code, 'INVALID_REFRESH_TOKEN');
  assert.equal((await me(flow.data.accessToken)).status, 401);
  assert.equal((await me(other.data.accessToken)).status, 200);
  flow = other;
});

test('logout-all revokes every device', async () => {
  const other = await login('bob');
  const result = await call('/auth/logout-all', { method: 'POST', access: flow.data.accessToken });
  assert.equal(result.status, 200);
  assert.equal(result.cookie, 'hacore_refresh=');
  for (const device of [flow, other]) {
    assert.equal((await refresh(device.cookie)).status, 401);
    assert.equal((await me(device.data.accessToken)).status, 401);
  }
});

test('lists own devices and revokes a selected session', async () => {
  const first = await login('bob');
  const second = await login('bob');
  const list = await sessions(first.data.accessToken);
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 2);
  assert.equal(list.data.filter(({ current }) => current).length, 1);
  const target = list.data.find(({ current }) => !current);
  assert.equal(target.tokenHash, undefined);
  assert.equal((await call(`/auth/sessions/${target.id}`, { method: 'DELETE', access: first.data.accessToken })).status, 200);
  assert.equal((await refresh(second.cookie)).status, 401);
  assert.equal((await me(first.data.accessToken)).status, 200);
  flow = first;
});

test('cannot revoke another account session', async () => {
  const other = await login('alice');
  const list = await sessions(other.data.accessToken);
  assert.ok(list.data.length > 0);
  const result = await call(`/auth/sessions/${list.data[0].id}`, { method: 'DELETE', access: flow.data.accessToken });
  assert.equal(result.status, 404);
  assert.equal((await me(other.data.accessToken)).status, 200);
});

test('reads and updates profile with a strict field allowlist', async () => {
  profile = await login('alice');
  const access = profile.data.accessToken;
  await db.user.update({ where: { id: alice.id }, data: { fullName: null } });
  const existing = await call('/users/me', { access });
  assert.equal(existing.data.id, alice.id);
  assert.equal(existing.data.fullName, 'alice');
  const result = await call('/users/me', { access, method: 'PATCH', body: { fullName: '  Hà Core  ' } });
  assert.equal(result.data.fullName, 'Hà Core');
  assert.equal((await call('/users/me', { access, method: 'PATCH', body: { fullName: 'A', role: 'ADMIN' } })).status, 400);
});

test('changing password verifies current password and revokes all sessions', async () => {
  const other = await login('alice');
  const update = (currentPassword) => call('/users/me/password', {
    method: 'PATCH', access: profile.data.accessToken, body: { currentPassword, newPassword, confirmPassword: newPassword },
  });
  assert.equal((await update('incorrect')).error.code, 'INVALID_CURRENT_PASSWORD');
  const result = await update(password);
  assert.equal(result.status, 200);
  assert.equal(result.cookie, 'hacore_refresh=');
  for (const device of [profile, other]) {
    assert.equal((await refresh(device.cookie)).status, 401);
    assert.equal((await me(device.data.accessToken)).status, 401);
  }
  assert.equal((await login('alice', password)).status, 401);
  assert.equal((await login('alice', newPassword)).status, 200);
});

test('rejects protected endpoints without a JWT', async () => {
  for (const path of ['/auth/me', '/auth/sessions', '/users/me']) assert.equal((await call(path)).status, 401);
});

test('checks CSRF origin/header, request body size, and CORS', async () => {
  const result = await call('/auth/login', { method: 'POST', csrf: false, body: { identifier: 'bob', password } });
  assert.equal(result.error.code, 'CSRF_REJECTED');
  const denied = await call('/auth/refresh', { method: 'POST', requestOrigin: 'https://unlisted.invalid' });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
  assert.equal((await call('/auth/login', {
    method: 'POST', body: { identifier: 'bob', password: 'x'.repeat(17_000) },
  })).status, 413);
  const cors = await fetch(`${base}/api/auth/login`, {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-csrf-protection,content-type' },
  });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('access-control-allow-credentials'), 'true');
});

test('health and OpenAPI expose the expected contract', async () => {
  assert.deepEqual((await call('/health')).data, { status: 'ok' });
  const spec = await fetch(`${base}/api/docs-json`).then((response) => response.json());
  assert.equal(Object.keys(spec.paths).filter((path) => !/^\/api\/(?:servers|agents?|audit-logs)(?:\/|$)/.test(path)).length, 11);
  assert.ok(spec.paths['/api/auth/refresh'].post);
  assert.ok(spec.paths['/api/users/me/password'].patch);
  assert.ok(spec.paths['/api/audit-logs'].get);
  assert.ok(spec.paths['/api/agents'].get);
  assert.ok(spec.paths['/api/servers/{id}/snapshots'].get);
});

test('read-only catalog audit exposes constraints, special indexes, triggers and functions', async () => {
  const { inspect } = await import('../scripts/audit-db.mjs');
  const report = await inspect(new URL(runtime.DATABASE_URL), 'public');
  assert.equal(report.transaction_read_only, 'on');
  assert.equal(report.tables.length, 8);
  assert.equal(report.missingTables.length, 0);
  assert.ok(report.columns.some(({ name, type }) => name === 'ip_address' && type === 'inet'));
  assert.ok(report.constraints.some(({ type, table_name }) => type === 'f' && table_name === 'refresh_tokens'));
  assert.ok(report.constraints.some(({ type, table_name }) => type === 'c' && table_name === 'users'));
  assert.ok(report.indexes.some(({ definition }) => definition.includes('lower((email)::text)')));
  assert.ok(report.indexes.some(({ name, predicate }) => name === 'uq_agents_current_server' && predicate));
  assert.ok(report.triggers.some(({ definition }) => definition.includes('BEFORE UPDATE')));
  assert.ok(report.functions.some(({ signature }) => signature.endsWith('set_updated_at()')));
});

test('ADMIN bootstrap is explicit and writes its audit event', async () => {
  await exec(process.execPath, ['dist/scripts/bootstrap-admin.js'], {
    env: { ...runtime, ADMIN_USERNAME: 'ops.admin', ADMIN_EMAIL: 'ops@example.test', ADMIN_FULL_NAME: 'Operator',
      ADMIN_PASSWORD: password, ADMIN_CONFIRM_PASSWORD: password },
  });
  const admin = await db.user.findFirst({ where: { username: 'ops.admin' } });
  assert.equal(admin.role, 'ADMIN');
  assert.equal(await db.auditLog.count({ where: { action: 'ADMIN_BOOTSTRAP', userId: admin.id } }), 1);
});

test('records all required audit actions', async () => {
  const actions = new Set((await db.auditLog.findMany()).map(({ action }) => action));
  for (const expected of ['REGISTER', 'LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGOUT', 'LOGOUT_ALL',
    'PASSWORD_CHANGED', 'PROFILE_UPDATED', 'SESSION_REVOKED', 'ADMIN_BOOTSTRAP']) assert.ok(actions.has(expected), expected);
  assert.ok(await db.auditLog.count({ where: { action: 'LOGIN_FAILED', status: 'FAILED' } }) > 0);
});

test('limits failed login attempts per normalized identity', async () => {
  for (let count = 0; count < 10; count++) {
    assert.equal((await login('unknown-user', 'bad')).status, 401);
  }
  const rejected = await login(' UNKNOWN-USER ', 'bad');
  assert.equal(rejected.status, 429);
  assert.ok(Number(rejected.headers.get('retry-after')) > 0);
});

test('compiled Vercel handler serves health, auth and reuses its application', async () => {
  const handler = require('../dist/api/index.js').default;
  functionServer = createServer((request, response) => { void handler(request, response); });
  const at = await listen(functionServer);
  const results = await Promise.all([call('/health', { at }), call('/health', { at }), call('/auth/me', { at })]);
  assert.deepEqual(results.map(({ status }) => status), [200, 200, 401]);
  const rewritten = await call('/index?__hacore_path=health', { at });
  assert.equal(rewritten.status, 200);
  const logged = await call('/auth/login', { at, method: 'POST', body: { identifier: 'ops.admin', password } });
  assert.equal(logged.status, 200);
  assert.equal(logged.data.user.role, 'ADMIN');
});

test('local and Vercel preserve and validate both pagination APIs', async () => {
  const handler = require('../dist/api/index.js').default;
  const server = createServer((request, response) => { void handler(request, response); });
  try {
    await checkPagination({ call, local: base, functionUrl: await listen(server), identity, password });
  } finally {
    await new Promise(done => server.close(done));
  }
});

test('standalone compiled entry listens and serves health', async () => {
  const listener = createServer();
  const provisioned = await listen(listener);
  const port = listener.address().port;
  await new Promise((done) => listener.close(done));
  standalone = spawn(process.execPath, ['dist/src/main.js'], {
    env: { ...runtime, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Standalone startup timed out')), 8000);
    standalone.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('VPSHub API listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    standalone.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Standalone exited ${code}`)); });
  });
  assert.equal((await call('/health', { at: provisioned })).status, 200);
});

test('fleet ownership, one-use enrollment, lease isolation and revocation', async () => {
  await register(identity('fleet-owner'));
  await register(identity('fleet-outsider'));
  const ownerLogin = await login('fleet-owner');
  const outsiderLogin = await login('fleet-outsider');
  const ownerAccess = ownerLogin.data.accessToken;
  const outsiderAccess = outsiderLogin.data.accessToken;
  const ownerRequest = (path, method = 'GET', body) => call(path, { method, body, access: ownerAccess });
  const agentRequest = (path, credential, body) => call('/agent' + path, { method: 'POST', body, access: credential });
  const enroll = (token) => agentRequest('/register', undefined, { registrationToken: token, version: '0.1.0' });
  const finishInitial = async (credential) => {
    const leased = (await agentRequest('/tasks/poll', credential)).data.task;
    assert.equal(leased.action, 'SYSTEM_INFO');
    const collected = await agentRequest('/tasks/' + leased.id + '/result', credential, {
      status: 'SUCCESS', leaseToken: leased.leaseToken,
      result: { hostname: 'local-agent', osName: 'Linux', osVersion: '17', kernel: '6.8',
        architecture: 'amd64', cpuModel: 'Test', cpuCores: 1, totalRamBytes: 1000,
        totalDiskBytes: 5000, uptimeSeconds: 42, ipAddress: null, interfaces: [] },
    });
    assert.equal(collected.status, 200);
  };

  const created = await ownerRequest('/servers', 'POST', { name: 'Fixture VPS' });
  assert.equal(created.status, 201);
  assert.equal(created.data.server.status, 'PENDING');
  const id = created.data.server.id;
  const path = '/servers/' + id;
  const other = await call('/servers', { method: 'POST', body: { name: 'Other VPS' }, access: outsiderAccess });
  assert.equal(other.status, 201);
  const otherAgent = (await enroll(other.data.enrollment.registrationToken)).data.credential;
  await finishInitial(otherAgent);
  const owned = await ownerRequest('/servers?page=1&limit=1');
  assert.equal(owned.data.total, 1);
  assert.equal(owned.data.items[0].id, id);
  for (const [method, suffix, body] of [
    ['GET', ''], ['PATCH', '', { name: 'Other user' }], ['DELETE', ''],
    ['POST', '/registration-token'], ['GET', '/agent'], ['POST', '/agent/revoke'],
    ['GET', '/metrics'], ['POST', '/refresh', { action: 'SYSTEM_INFO' }],
    ['GET', '/tasks'], ['GET', '/tasks/00000000-0000-4000-8000-000000000001'],
  ]) {
    assert.equal((await call(path + suffix, { method, body, access: outsiderAccess })).status, 404,
      method + ' ' + suffix);
  }
  assert.equal((await ownerRequest(path, 'PATCH', {})).status, 400);
  assert.equal((await ownerRequest(path, 'PATCH', { name: 'Renamed' })).data.name, 'Renamed');

  const expired = created.data.enrollment.registrationToken;
  const hash = createHash('sha256').update(expired).digest('hex');
  await db.agent_registration_tokens.update({ where: { token_hash: hash },
    data: { created_at: new Date(Date.now() - 5000), expires_at: new Date(Date.now() - 1000) } });
  assert.equal((await enroll(expired)).error.code, 'INVALID_REGISTRATION_TOKEN');
  const renewed = await ownerRequest(path + '/registration-token', 'POST');
  assert.equal(renewed.status, 201);
  const token = renewed.data.registrationToken;
  const registrations = await Promise.all([enroll(token), enroll(token)]);
  assert.deepEqual(registrations.map(({ status }) => status).sort(), [201, 401]);
  assert.equal((await enroll(token)).status, 401);
  const enrollmentIdentity = registrations.find(({ status }) => status === 201).data;
  const credential = enrollmentIdentity.credential;
  assert.equal((await ownerRequest(path + '/agent')).data.token_hash, undefined);
  assert.equal((await ownerRequest(path)).data.status, 'ONLINE');
  assert.equal((await ownerRequest(path + '/registration-token', 'POST')).status, 409);
  assert.equal((await agentRequest('/heartbeat', 'a'.repeat(64))).status, 401);
  assert.equal((await agentRequest('/heartbeat', ownerAccess)).status, 401);
  assert.equal((await agentRequest('/heartbeat', credential, { version: '0.1.1' })).status, 200);
  assert.equal((await ownerRequest(path + '/agent')).data.version, '0.1.1');
  await finishInitial(credential);
  assert.equal((await ownerRequest(path)).data.hostname, 'local-agent');

  assert.equal((await ownerRequest(path + '/refresh', 'POST', { action: 'SHELL' })).status, 400);
  const queued = await ownerRequest(path + '/refresh', 'POST', { action: 'GET_METRICS' });
  assert.equal(queued.status, 202);
  const taskId = queued.data.id;
  assert.equal((await ownerRequest(path + '/refresh', 'POST', { action: 'GET_METRICS' })).data.id, taskId);
  assert.equal((await agentRequest('/tasks/poll', otherAgent)).data.task, null);
  const polls = await Promise.all([agentRequest('/tasks/poll', credential), agentRequest('/tasks/poll', credential)]);
  assert.equal(polls.filter(({ data }) => data.task).length, 1);
  const previous = polls.find(({ data }) => data.task).data.task;
  assert.equal(previous.id, taskId);
  const resultPath = '/tasks/' + taskId + '/result';
  const data = {
    cpuUsage: 24, load1m: 0.5, load5m: 1, load15m: 2, ramUsedBytes: 1000, ramTotalBytes: 3000,
    swapUsedBytes: 0, swapTotalBytes: 0, diskUsedBytes: 10, diskTotalBytes: 100, networkRxBytes: 500,
    networkTxBytes: 400, networkRxSpeed: 100, networkTxSpeed: 20, uptimeSeconds: 50, processCount: 77,
  };
  const payload = { status: 'SUCCESS', leaseToken: previous.leaseToken, result: data };
  assert.equal((await agentRequest(resultPath, otherAgent, payload)).status, 409);

  await db.agent_tasks.update({ where: { id: taskId }, data: { lease_expires_at: new Date(Date.now() - 500) } });
  assert.equal((await agentRequest(resultPath, credential, payload)).status, 409);
  const reissued = (await agentRequest('/tasks/poll', credential)).data.task;
  assert.notEqual(reissued.leaseToken, previous.leaseToken);
  assert.equal((await agentRequest(resultPath, credential, payload)).status, 409);
  const current = { ...payload, leaseToken: reissued.leaseToken };
  assert.equal((await agentRequest(resultPath, credential, { ...current, result: { ...data, ramUsedBytes: 5000 } })).status, 400);
  assert.equal((await agentRequest(resultPath, credential, current)).status, 200);
  assert.equal((await agentRequest(resultPath, credential, current)).status, 200);
  assert.equal((await ownerRequest(path + '/metrics')).data.ram_used_bytes, '1000');
  const second = (await ownerRequest(path + '/refresh', 'POST', { action: 'GET_METRICS' })).data.id;
  const next = (await agentRequest('/tasks/poll', credential)).data.task;
  assert.equal(second, next.id);
  assert.equal((await agentRequest('/tasks/' + next.id + '/result', credential,
    { ...current, leaseToken: next.leaseToken, result: { ...data, ramUsedBytes: 2000 } })).status, 200);
  assert.equal((await ownerRequest(path + '/metrics')).data.ram_used_bytes, '2000');
  assert.equal(await db.server_metrics.count({ where: { server_id: id } }), 1);
  assert.equal((await ownerRequest(path + '/tasks/' + taskId)).data.lease_token, undefined);

  const commands = [];
  db.$on('query', ({ query }) => commands.push(query.trim().split(/\s/, 1)[0]));
  assert.equal((await agentRequest('/tasks/poll', credential)).data.task, null);
  assert.deepEqual(commands.splice(0), ['SELECT', 'SELECT']);
  await db.agents.update({ where: { id: enrollmentIdentity.agentId },
    data: { last_seen_at: new Date(Date.now() - 301_000) } });
  commands.length = 0;
  assert.equal((await agentRequest('/tasks/poll', credential)).data.task, null);
  console.log('PostgreSQL fallback with due heartbeat', commands.splice(0));

  const pending = (await ownerRequest(path + '/refresh', 'POST', { action: 'LIST_PORTS' })).data.id;
  assert.equal((await ownerRequest(path + '/agent/revoke', 'POST')).status, 200);
  assert.equal((await agentRequest('/tasks/poll', credential)).status, 401);
  assert.equal((await ownerRequest(path + '/tasks/' + pending)).data.status, 'CANCELLED');
  assert.equal((await ownerRequest(path, 'DELETE')).status, 200);
  assert.equal((await ownerRequest(path)).data.status, 'DISABLED');
  assert.equal((await ownerRequest(path + '/tasks/' + taskId)).data.status, 'SUCCESS');
  assert.equal((await ownerRequest(path + '/registration-token', 'POST')).status, 409);

  const log = new Set((await db.auditLog.findMany({ where: { server_id: id } })).map(({ action }) => action));
  for (const action of ['SERVER_CREATED', 'SERVER_UPDATED', 'AGENT_REGISTRATION_TOKEN_CREATED', 'AGENT_REGISTERED',
    'AGENT_TASK_QUEUED', 'AGENT_TASK_FINISHED', 'AGENT_REVOKED', 'SERVER_DISABLED']) assert.ok(log.has(action), action);
  assert.equal(await db.auditLog.count({ where: { task_id: taskId, action: 'AGENT_TASK_FINISHED' } }), 1);
});

test('permanent deletion removes scoped data, retains audit, and invalidates tokens in every connection state', async () => {
  const access = (await login('fleet-owner')).data.accessToken;
  const outsider = (await login('fleet-outsider')).data.accessToken;
  const request = (path, method = 'GET', body) => call(path, { method, body, access });
  const agent = (path, credential, body) => call('/agent' + path, { method: 'POST', body, access: credential });
  const enroll = registrationToken => agent('/register', undefined, { registrationToken, version: '0.1.0' });
  const survivor = (await request('/servers', 'POST', { name: 'Surviving local test VPS' })).data;
  const survivorAgent = (await enroll(survivor.enrollment.registrationToken)).data;

  for (const state of ['ONLINE', 'OFFLINE', 'DISABLED', 'PENDING', 'UNKNOWN']) {
    const created = (await request('/servers', 'POST', { name: `Delete fixture ${state}`,
      ...(state === 'OFFLINE' ? { provider: 'AWS' } : {}) })).data;
    const id = created.server.id;
    const path = '/servers/' + id;
    const endpoint = path + '/permanent';
    const token = created.enrollment.registrationToken;
    let credential;
    let lease;
    if (state !== 'PENDING') {
      credential = (await enroll(token)).data.credential;
      lease = (await agent('/tasks/poll', credential)).data.task;
      await db.server_metrics.create({ data: { server_id: id, cpu_usage: 17 } });
      if (state === 'OFFLINE') {
        const lastSeen = new Date(Date.now() - 901_000);
        await db.servers.update({ where: { id }, data: { status: 'OFFLINE', last_seen_at: lastSeen } });
        await db.agents.updateMany({ where: { server_id: id }, data: { last_seen_at: lastSeen } });
      } else if (state === 'UNKNOWN') {
        await db.agents.updateMany({ where: { server_id: id }, data: { last_seen_at: null } });
        await db.servers.update({ where: { id }, data: { last_seen_at: null } });
      } else if (state === 'DISABLED') {
        assert.equal((await request(path, 'DELETE')).status, 200);
        assert.equal((await request(path)).data.status, 'DISABLED');
        assert.equal((await request(path + '/tasks')).data.total, 1);
      }
    }
    assert.equal((await request(path)).data.connectionStatus, state);
    const historical = await db.auditLog.findMany({ where: { server_id: id }, select: { id: true } });
    assert.equal((await call(endpoint, { method: 'DELETE' })).status, 401);
    assert.equal((await call(endpoint, { method: 'DELETE', access: outsider })).status, 404);
    const resultPath = lease && '/tasks/' + lease.id + '/result';
    const result = lease && { status: 'FAILED', leaseToken: lease.leaseToken, errorCode: 'COLLECTION_FAILED' };
    if (state === 'ONLINE') {
      const [first, second, heartbeat, finish] = await Promise.all([
        request(endpoint, 'DELETE'), request(endpoint, 'DELETE'),
        agent('/heartbeat', credential, { version: '0.1.1' }), agent(resultPath, credential, result),
      ]);
      assert.deepEqual([first.status, second.status].sort(), [200, 404]);
      assert.ok([200, 401].includes(heartbeat.status));
      assert.ok([200, 401].includes(finish.status));
    } else {
      assert.equal((await request(endpoint, 'DELETE')).status, 200);
    }
    assert.equal((await request(endpoint, 'DELETE')).status, 404);
    assert.equal((await request(path)).status, 404);
    assert.equal((await enroll(token)).error.code, 'INVALID_REGISTRATION_TOKEN');
    if (credential) {
      for (const [route, body] of [['/heartbeat'], ['/tasks/poll'], [resultPath, result], ['/revoke']]) {
        assert.equal((await agent(route, credential, body)).error.code, 'INVALID_AGENT_CREDENTIAL');
      }
    }
    for (const table of [db.agents, db.agent_tasks, db.server_metrics, db.agent_registration_tokens]) {
      assert.equal(await table.count({ where: { server_id: id } }), 0);
    }
    const logs = await db.auditLog.findMany({ where: { id: { in: historical.map(log => log.id) } } });
    assert.equal(logs.length, historical.length);
    assert.ok(logs.every(log => log.server_id === null && log.task_id === null));
    assert.equal(await db.auditLog.count({ where: { resource_id: id, action: 'SERVER_DELETED' } }), 1);
    const auditPath = '/audit-logs?serverId=' + id;
    assert.ok((await request(auditPath)).data.total >= historical.length + 1);
    assert.equal((await call(auditPath, { access: outsider })).data.total, 0);
  }
  assert.equal((await request('/servers/' + survivor.server.id)).status, 200);
  const survivingTask = (await agent('/tasks/poll', survivorAgent.credential)).data.task;
  assert.equal(survivingTask.action, 'SYSTEM_INFO');
  assert.equal((await agent('/revoke', survivorAgent.credential)).status, 200);
  assert.equal((await request('/servers/' + survivor.server.id + '/tasks/' + survivingTask.id)).data.status, 'CANCELLED');
});

test('Linux Agent completes enrollment and all five actions against Nest over HTTPS', {
  skip: process.env.VPSHUB_AGENT_E2E !== '1', timeout: 100_000,
}, async () => {
  const { mkdir, mkdtemp, rm, rmdir } = require('node:fs/promises');
  const { createServer: createHttpsServer } = require('node:https');
  const root = resolve(__dirname, '../..');
  const testDirectory = resolve(__dirname, '../.test-db');
  await mkdir(testDirectory, { recursive: true });
  const temporary = await mkdtemp(resolve(testDirectory, 'linux-agent-'));
  const dockerImage = 'golang:1.25-bookworm';
  const shared = ['--mount', 'type=bind,source=' + temporary + ',target=/state'];
  const tls = ['--mount', 'type=bind,source=' + temporary + ',target=/tls,readonly'];
  const binary = ['--mount', 'type=bind,source=' + resolve(root, process.env.VPSHUB_AGENT_BINARY_DIR ?? 'agent/dist') + ',target=/artifacts,readonly'];
  let server;
  let container;
  let volume;
  try {
    await exec('docker', ['run', '--rm', ...shared, dockerImage, 'openssl', 'req', '-x509', '-newkey',
      'rsa:2048', '-nodes', '-keyout', '/state/key.pem', '-out', '/state/ca.pem',
      '-days', '1', '-subj', '/CN=host.docker.internal', '-addext', 'subjectAltName=DNS:host.docker.internal']);
    server = createHttpsServer({ key: await readFile(resolve(temporary, 'key.pem')),
      cert: await readFile(resolve(temporary, 'ca.pem')) }, app.getHttpAdapter().getInstance());
    server.listen(0, '0.0.0.0');
    await once(server, 'listening');
    const backend = 'https://host.docker.internal:' + server.address().port;
    const logged = await login('fleet-owner');
    const access = logged.data.accessToken;
    const created = await call('/servers', { method: 'POST', body: { name: 'Linux binary HTTPS fixture' }, access });
    assert.equal(created.status, 201);
    const prefix = '/servers/' + created.data.server.id;
    const name = 'vpshub-agent-e2e-' + randomBytes(6).toString('hex');
    await exec('docker', ['volume', 'create', name]);
    volume = name;
    const runtimeArgs = [...tls, ...binary, '--mount', 'type=volume,source=' + volume + ',target=/state',
      '-e', 'SSL_CERT_FILE=/tls/ca.pem', dockerImage,
      '/artifacts/vpshub-agent-linux-amd64'];
    const agentArgs = ['--backend', backend, '--identity', '/state/identity.json'];
    const registration = spawn('docker', ['run', '--rm', '-i', ...runtimeArgs, 'register', ...agentArgs],
      { stdio: ['pipe', 'ignore', 'inherit'] });
    registration.stdin.end(created.data.enrollment.registrationToken + '\n');
    const [code] = await once(registration, 'exit');
    assert.equal(code, 0);
    const claimed = (await exec('docker', ['run', '--rm', '-d', ...runtimeArgs, 'run', ...agentArgs])).stdout.trim();
    assert.match(claimed, /^[a-f0-9]{64}$/);
    container = claimed;
    for (const action of ['GET_METRICS', 'LIST_PROCESSES', 'LIST_PORTS', 'DETECT_SOFTWARE']) {
      const enqueued = await call(prefix + '/refresh', { method: 'POST', body: { action }, access });
      assert.equal(enqueued.status, 202);
    }
    const deadline = Date.now() + 50_000;
    let tasks = [];
    do {
      tasks = (await call(prefix + '/tasks', { access })).data.items;
      if (tasks.length === 5 && tasks.every(({ status }) => status === 'SUCCESS')) break;
      await new Promise((done) => setTimeout(done, 750));
    } while (Date.now() < deadline);
    assert.deepEqual(Object.fromEntries(tasks.map(({ action, status }) => [action, status])), {
      DETECT_SOFTWARE: 'SUCCESS', LIST_PORTS: 'SUCCESS', LIST_PROCESSES: 'SUCCESS',
      GET_METRICS: 'SUCCESS', SYSTEM_INFO: 'SUCCESS',
    });
    assert.ok((await call(prefix + '/metrics', { access })).data.ram_total_bytes);
    const snapshots = (await call(prefix + '/snapshots', { access })).data;
    assert.equal(Object.values(snapshots).filter(snapshot => snapshot?.status === 'SUCCESS').length, 5);
    const reported = (await call(prefix + '/agent', { access })).data;
    if (process.env.VPSHUB_AGENT_BINARY_DIR) {
      assert.equal(reported.version, '0.2.1');
      assert.equal(snapshots.SYSTEM_INFO.collectedAtSource, 'TASK_STARTED');
    } else {
      assert.equal(reported.version, '0.3.0');
      assert.equal(snapshots.SYSTEM_INFO.collectedAtSource, 'AGENT');
      assert.equal(snapshots.SYSTEM_INFO.result.agentVersion, '0.3.0');
      assert.ok(snapshots.SYSTEM_INFO.result.privateIpv4);
      assert.equal(snapshots.SYSTEM_INFO.result.publicIpv4, null);
      assert.ok(snapshots.SYSTEM_INFO.result.bootedAt);
    }
    const interval = Number(process.env.VPSHUB_AGENT_BENCH_SECONDS ?? 0);
    if (interval > 0) {
      const sample = async () => {
        const { stdout } = await exec('docker', ['exec', claimed, 'sh', '-c',
          'grep VmRSS /proc/1/status; head -n 1 /sys/fs/cgroup/cpu.stat; cat /proc/1/net/dev']);
        const [memory, cpu, , , ...interfaces] = stdout.trim().split(/\r?\n/);
        return { rssKiB: Number(memory.match(/\d+/)[0]), cpuUsec: Number(cpu.match(/\d+/)[0]),
          netBytes: interfaces.filter(line => !line.trimStart().startsWith('lo:')).reduce((total, line) => {
            const counters = line.split(':')[1].trim().split(/\s+/).map(Number);
            return total + counters[0] + counters[8];
          }, 0) };
      };
      await new Promise(done => setTimeout(done, 6000));
      const before = await sample();
      await new Promise(done => setTimeout(done, interval * 1000));
      const after = await sample();
      console.log('Agent idle benchmark', { version: reported.version, seconds: interval, rssKiB: after.rssKiB,
        cpuUsec: after.cpuUsec - before.cpuUsec, netBytes: after.netBytes - before.netBytes });
    }
  } finally {
    try {
      if (container) await exec('docker', ['stop', '--time', '3', container]);
    } finally {
      if (server) await new Promise((done) => server.close(done));
      if (volume) await exec('docker', ['volume', 'rm', volume]);
      for (const file of ['key.pem', 'ca.pem']) await rm(resolve(temporary, file), { force: true });
      await rmdir(temporary);
    }
  }
});

test('monitoring expires queued work, exposes owner-only history, and gates refresh by evidence', async () => {
  const { hashPassword } = require('../dist/src/common/utils/credentials.js');
  const loginAccount = async name => {
    await db.user.create({ data: { username: name, email: `${name}@example.test`, passwordHash: await hashPassword(password) } });
    return (await login(name)).data.accessToken;
  };
  const access = await loginAccount('monitoring-owner');
  const otherAccess = await loginAccount('monitoring-other');
  const create = await call('/servers', { access, method: 'POST', body: { name: 'Monitoring server' } });
  const id = create.data.server.id;
  const path = `/servers/${id}`;
  const owned = (route, options = {}) => call(path + route, { access, ...options });
  assert.equal((await owned('')).data.connectionStatus, 'PENDING');
  const registered = await call('/agent/register', { method: 'POST', body: { version: '0.2.1',
    registrationToken: create.data.enrollment.registrationToken } });
  const agent = registered.data;
  assert.equal((await owned('')).data.connectionStatus, 'ONLINE');
  const initial = (await owned('/tasks')).data.items[0];
  await db.agent_tasks.update({ where: { id: initial.id }, data: { created_at: new Date(Date.now() - 601_000) } });
  const expired = await owned('/tasks?action=SYSTEM_INFO&status=TIMEOUT&limit=1');
  assert.equal(expired.data.items[0].error_message, 'TASK_QUEUE_EXPIRED');
  const agentCall = (route, body) => call('/agent' + route, { method: 'POST', body, access: agent.credential });
  assert.equal((await agentCall('/tasks/poll', { version: '0.2.1' })).data.task, null);
  assert.equal((await owned(`/tasks/${initial.id}`)).data.status, 'TIMEOUT');
  await db.agents.update({ where: { id: agent.agentId }, data: { last_seen_at: new Date(Date.now() - 901_000) } });
  assert.equal((await owned('')).data.connectionStatus, 'OFFLINE');
  const refresh = () => owned('/refresh', { method: 'POST', body: { action: 'GET_METRICS' } });
  assert.equal((await refresh()).error.code, 'AGENT_OFFLINE');
  await db.agents.update({ where: { id: agent.agentId }, data: { last_seen_at: null } });
  assert.equal((await owned('')).data.connectionStatus, 'UNKNOWN');
  const concurrent = await Promise.all([refresh(), refresh()]);
  assert.equal(concurrent[0].status, 202);
  assert.equal(concurrent[1].data.id, concurrent[0].data.id);
  const audit = await call(`/audit-logs?serverId=${id}&action=AGENT_TASK_QUEUED&status=SUCCESS&limit=20`, { access });
  assert.equal(audit.data.total, 2);
  assert.ok(audit.data.items.every(item => item.serverId === id && !Object.hasOwn(item, 'details')));
  assert.equal((await call(`/audit-logs?serverId=${id}`, { access: otherAccess })).data.total, 0);
  assert.equal((await call('/audit-logs?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z', { access })).error.code, 'INVALID_AUDIT_RANGE');
  assert.equal((await call(`/agents?search=Monitoring&status=UNKNOWN&limit=1`, { access })).data.items[0].id, agent.agentId);
  assert.equal((await call('/agents?search=Monitoring', { access: otherAccess })).data.total, 0);
  assert.equal((await owned('/snapshots', { access: otherAccess })).status, 404);
  assert.equal((await agentCall('/heartbeat', { version: '0.3.0', startup: true })).status, 200);
  assert.equal((await agentCall('/heartbeat', { version: '0.3.0', startup: true })).status, 200);
  assert.equal((await owned('/tasks?action=SYSTEM_INFO&status=PENDING')).data.total, 1);
  assert.equal((await owned('/agent')).data.version, '0.3.0');
  assert.equal((await owned('/agent')).data.permissions, null);
  const standard = { mode: 'STANDARD', user: 'vpshub-agent', uid: 998, filesystem: 'WORKSPACES' };
  const administrator = { mode: 'ADMINISTRATOR', user: 'root', uid: 0, filesystem: 'HOST' };
  const report = permissions => agentCall('/heartbeat', { startup: true, version: '0.5.1', permissions });
  assert.equal((await report({ ...administrator, uid: 998 })).status, 400);
  assert.equal((await report({ ...standard, unexpected: 'ignored' })).status, 400);
  assert.equal((await agentCall('/heartbeat', { version: '0.5.1', permissions: administrator })).status, 400);
  assert.equal((await report(standard)).status, 200);
  assert.equal((await report(standard)).status, 200);
  assert.deepEqual((await owned('/agent')).data.permissions, standard);
  assert.equal((await call(path + '/agent', { access: otherAccess })).status, 404);
  assert.equal((await report(administrator)).status, 200);
  assert.deepEqual((await owned('/agent')).data.permissions, administrator);
  assert.equal(await db.auditLog.count({ where: { server_id: id, action: 'AGENT_PERMISSIONS_REPORTED' } }), 2);
  assert.equal((await agentCall('/heartbeat', { startup: true, version: '0.3.0' })).status, 200);
  assert.equal((await owned('/agent')).data.permissions, null);
  await owned('/agent/revoke', { method: 'POST' });
  assert.equal((await owned('/agent')).data.connectionStatus, 'DISABLED');
  assert.equal((await agentCall('/heartbeat', { version: '0.3.0', startup: true })).status, 401);
});

test('permanent-delete cleanup survives interrupted Vercel invocations and retries Redis and R2 independently', {
  skip: process.env.VPSHUB_REDIS_E2E !== '1', timeout: 65_000,
}, () => testDeletedServerCleanup({ call, db, identity, listen, password }));

test('Redis transport reconciles cache loss and outage and measures idle command usage', {
  skip: process.env.VPSHUB_REDIS_E2E !== '1', timeout: 90_000,
}, async () => {
  const { createClient } = require('redis');
  const { AgentState } = require('../dist/src/modules/fleet/agent-state.js');
  const redis = createClient({ url: 'redis://127.0.0.1:56379', socket: { reconnectStrategy: false } });
  redis.on('error', () => {});
  await redis.connect();
  let redisApp;
  let outage = false;
  let failSignal = false;
  let trips = 0;
  let bytes = 0;
  const rest = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    const requestBody = Buffer.concat(parts);
    const command = JSON.parse(requestBody);
    trips++;
    bytes += requestBody.length;
    response.setHeader('Content-Type', 'application/json');
    if (outage || (failSignal && command[0] === 'EVAL' && command[1].includes("'pending', ARGV[1], 'activeUntil'"))) {
      response.statusCode = 503;
      response.end('{}');
      return;
    }
    try {
      const reply = request.url === '/pipeline'
        ? await Promise.all(command.map(async (item) => ({ result: await redis.sendCommand(item.map(String)) })))
        : { result: await redis.sendCommand(command.map(String)) };
      const payload = JSON.stringify(reply);
      bytes += Buffer.byteLength(payload);
      response.end(payload);
    } catch {
      response.statusCode = 502;
      response.end('{}');
    }
  });
  const namespace = 'vpshub:transport-test:' + randomBytes(4).toString('hex');
  const variables = {
    AGENT_TRANSPORT: 'redis', AGENT_IDLE_POLL_SECONDS: '240', AGENT_AUTH_CACHE_SECONDS: '1800',
    AGENT_RECONCILE_SECONDS: '900', REDIS_REST_TOKEN: 'isolated-fixture', RATE_LIMIT_NAMESPACE: namespace,
    REDIS_REST_URL: await listen(rest),
  };
  const prior = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, variables);
    ({ app: redisApp } = await createApplication('standalone'));
    await redisApp.listen(0, '127.0.0.1');
    const at = await redisApp.getUrl();
    const dbRedis = redisApp.get(Database);
    let queries = 0;
    dbRedis.$on('query', () => { queries++; });
    const auth = await call('/auth/login', {
      at, method: 'POST', body: { identifier: 'fleet-owner', password },
    });
    assert.equal(auth.status, 200);
    const access = auth.data.accessToken;
    const ownerRequest = (path, method = 'GET', body) => call(path, { at, method, body, access });
    const agentRequest = (route, credential, body) => call('/agent' + route, {
      at, method: 'POST', body, access: credential,
    });
    const poll = (agent) => agentRequest('/tasks/poll', agent.credential, { version: '0.1.0' });
    const finish = (agent, lease) => agentRequest('/tasks/' + lease.id + '/result', agent.credential,
      { status: 'FAILED', leaseToken: lease.leaseToken, errorCode: 'COLLECTION_FAILED' });
    const enqueue = (agent, action) => ownerRequest(agent.path + '/refresh', 'POST', { action });
    const agents = [];
    for (let index = 0; index < 10; index++) {
      const created = await ownerRequest('/servers', 'POST', { name: 'Redis fixture ' + index });
      const enrolled = await agentRequest('/register', undefined,
        { registrationToken: created.data.enrollment.registrationToken, version: '0.1.0' });
      assert.equal(enrolled.status, 201);
      const agent = { ...enrolled.data, path: '/servers/' + created.data.server.id };
      agent.hash = createHash('sha256').update(agent.credential).digest('hex');
      agent.key = 'vpshub:agent:' + namespace + ':' + agent.hash;
      const first = await poll(agent);
      assert.equal(first.data.task.action, 'SYSTEM_INFO');
      assert.equal((await finish(agent, first.data.task)).status, 200);
      const active = await poll(agent);
      assert.equal(active.data.mode, 'ACTIVE');
      assert.equal(active.data.nextPollAfterSeconds, 5);
      await redis.hSet(agent.key, 'activeUntil', '0');
      agents.push(agent);
    }
    const stats = async () => {
      const info = await redis.sendCommand(['INFO', 'commandstats']);
      return Object.fromEntries([...info.matchAll(/cmdstat_(\w+):calls=(\d+)/g)].map((item) => [item[1], Number(item[2])]));
    };
    for (const count of [1, 3, 5, 10]) {
      const initial = await stats();
      const before = { trips, bytes, queries };
      const start = performance.now();
      for (let round = 0; round < 5; round++) {
        const responses = await Promise.all(agents.slice(0, count).map(poll));
        assert.ok(responses.every(({ status, data }) => status === 200 && data.task === null && data.mode === 'IDLE' &&
          data.nextPollAfterSeconds === 240));
      }
      const elapsedMs = performance.now() - start;
      const end = await stats();
      const total = count * 5;
      assert.equal(trips - before.trips, total);
      assert.equal(queries - before.queries, total);
      for (const cmd of ['eval', 'hmget', 'hset']) assert.equal(end[cmd] - initial[cmd], total);
      console.log('Redis idle sample', { vps: count, polls: total, redisHttp: trips - before.trips,
        redisCommands: 3 * total, redisBodyBytes: bytes - before.bytes, postgresQueries: queries - before.queries,
        meanRoundMs: Number((elapsedMs / 5).toFixed(2)) });
    }
    const agent = agents[0];
    await redis.hSet(agent.key, 'nextDbAt', '0');
    const reconcileStart = { trips, bytes, queries };
    assert.equal((await poll(agent)).data.mode, 'IDLE');
    assert.equal(trips - reconcileStart.trips, 2);
    // Cache repopulation now shares the server row lock with permanent deletion.
    assert.equal(queries - reconcileStart.queries, 6);
    console.log('Redis reconciliation sample', { redisHttp: trips - reconcileStart.trips,
      redisBodyBytes: bytes - reconcileStart.bytes, postgresQueries: queries - reconcileStart.queries });
    assert.equal((await ownerRequest(agent.path)).data.connectionStatus, 'ONLINE');
    assert.equal((await ownerRequest(agent.path + '/agent')).data.token_hash, undefined);
    assert.equal((await agentRequest('/tasks/poll', 'Z'.repeat(64))).status, 401);

    await redis.hSet(agent.key, 'seen', String(Date.now() - 800_000));
    const offline = await ownerRequest(agent.path);
    assert.equal(offline.data.status, 'OFFLINE');
    assert.equal(offline.data.connectionStatus, 'OFFLINE');
    assert.equal((await poll(agent)).status, 200);

    await redis.hSet(agent.key, 'authUntil', '0');
    const beforeExpired = queries;
    assert.equal((await poll(agent)).status, 200);
    assert.ok(queries > beforeExpired);
    assert.equal(Boolean(await redis.hExists(agent.key, 'auth')), true);

    failSignal = true;
    const unsignaled = await enqueue(agent, 'GET_METRICS');
    assert.equal(unsignaled.status, 202);
    assert.equal(Boolean(await redis.hExists(agent.key, 'pending')), false);
    const noSignal = await poll(agent);
    assert.equal(noSignal.data.task, null);
    failSignal = false;
    await redis.hSet(agent.key, 'nextDbAt', '0');
    const recovered = await poll(agent);
    assert.equal(recovered.data.task.id, unsignaled.data.id);
    const duplicates = await Promise.all([enqueue(agent, 'GET_METRICS'), enqueue(agent, 'GET_METRICS')]);
    assert.equal(duplicates[0].data.id, recovered.data.task.id);
    assert.equal(duplicates[1].data.id, recovered.data.task.id);
    assert.equal((await finish(agent, recovered.data.task)).status, 200);

    const [processes, ports] = await Promise.all([enqueue(agent, 'LIST_PROCESSES'), enqueue(agent, 'LIST_PORTS')]);
    assert.equal(processes.status, 202);
    assert.equal(ports.status, 202);
    const racing = await Promise.all([poll(agent), poll(agent)]);
    assert.equal(racing.filter(({ data }) => data.task).length, 1);
    const lease = racing.find(({ data }) => data.task).data.task;
    await dbRedis.agent_tasks.update({ where: { id: lease.id }, data: { lease_expires_at: new Date(Date.now() - 1000) } });
    assert.equal((await finish(agent, lease)).status, 409);
    const next = (await poll(agent)).data.task;
    assert.equal(next.id, lease.id);
    assert.notEqual(next.leaseToken, lease.leaseToken);
    assert.equal((await finish(agent, next)).status, 200);
    assert.equal(Boolean(await redis.hExists(agent.key, 'pending')), true);
    const remaining = (await poll(agent)).data.task;
    assert.notEqual(remaining.id, next.id);
    assert.equal((await finish(agent, remaining)).status, 200);

    const state = redisApp.get(AgentState);
    await poll(agent);
    await state.signal(agent.hash);
    const stale = await redis.hGet(agent.key, 'pending');
    await state.signal(agent.hash);
    await state.clear(agent.hash, stale);
    assert.notEqual(await redis.hGet(agent.key, 'pending'), stale);

    outage = true;
    const during = await enqueue(agent, 'DETECT_SOFTWARE');
    assert.equal(during.status, 202);
    assert.equal((await ownerRequest(agent.path)).data.connectionStatus, 'UNKNOWN');
    const beforeOutage = queries;
    const denied = await poll(agent);
    assert.equal(denied.status, 503);
    assert.equal(denied.error.code, 'AGENT_TRANSPORT_DEGRADED');
    assert.equal(denied.headers.get('retry-after'), '360');
    assert.equal(queries, beforeOutage + 1);

    outage = false;
    await redis.flushDb();
    const afterFlush = await poll(agent);
    assert.equal(afterFlush.data.task.id, during.data.id);
    assert.equal((await finish(agent, afterFlush.data.task)).status, 200);
    const identityBeforeRevoke = await redisApp.get(require('../dist/src/modules/fleet/fleet.service.js').FleetService)
      .authenticateHash(agent.hash);
    assert.ok(await redis.hExists(agent.key, 'auth'));
    assert.equal((await ownerRequest(agent.path + '/agent/revoke', 'POST')).status, 200);
    assert.equal(await state.remember(agent.hash, identityBeforeRevoke, Date.now(), true), false);
    assert.equal((await poll(agent)).status, 401);

    // PostgreSQL still rejects the credential if a revoke signal is lost.
    const second = agents[1];
    const pending = await enqueue(second, 'LIST_PORTS');
    assert.equal(pending.status, 202);
    outage = true;
    assert.equal((await ownerRequest(second.path + '/agent/revoke', 'POST')).status, 200);
    outage = false;
    assert.equal((await poll(second)).status, 401);

    const third = agents[2];
    assert.equal((await poll(third)).status, 200);
    assert.ok(await redis.hExists(third.key, 'auth'));
    outage = true;
    assert.equal((await ownerRequest(third.path + '/permanent', 'DELETE')).status, 200);
    outage = false;
    assert.ok(await redis.hExists(third.key, 'auth'));
    assert.equal((await poll(third)).status, 401);
    assert.equal((await agentRequest('/heartbeat', third.credential)).status, 401);

    const fourth = agents[3];
    assert.equal((await poll(fourth)).status, 200);
    const serverId = fourth.path.split('/').at(-1);
    const server = await dbRedis.servers.findUnique({ where: { id: serverId } });
    const prefix = 'vpshub:file:' + namespace + ':' + server.user_id + ':';
    const fileKey = prefix + serverId + ':upload-slots';
    const otherKey = prefix + agents[4].path.split('/').at(-1) + ':upload-slots';
    await redis.set(fileKey, 'fixture');
    await redis.set(otherKey, 'fixture');
    assert.equal((await ownerRequest('/servers/' + serverId.toUpperCase() + '/permanent', 'DELETE')).status, 200);
    assert.equal(await redis.get(fileKey), null);
    assert.equal(await redis.get(otherKey), 'fixture');
    assert.equal(Boolean(await redis.hExists(fourth.key, 'auth')), false);
  } finally {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (redisApp) await redisApp.close();
    await new Promise((done) => rest.close(done));
    await redis.quit();
  }
});
