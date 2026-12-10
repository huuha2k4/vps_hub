const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { createClient } = require('redis');
const { exerciseLinuxFileManager } = require('./file-manager-linux.cjs');
const { exerciseLinuxDockerManager } = require('./docker-manager-linux.cjs');
const { exerciseComposeR2 } = require('./docker-compose-r2.cjs');

async function fileManagerFixture({ createApplication, call, listen, Database, identity, password }) {
  const redis = createClient({ url: 'redis://127.0.0.1:56379', socket: { reconnectStrategy: false } });
  redis.on('error', () => {});
  await redis.connect();
  const commands = [];
  const rest = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const command = JSON.parse(Buffer.concat(chunks));
      commands.push(request.url === '/pipeline' ? command.map(item => item[0]).join(',') : command[0]);
      const reply = async item => ({ result: await redis.sendCommand(item.map(String)) });
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(request.url === '/pipeline' ? await Promise.all(command.map(reply)) : await reply(command)));
    } catch {
      response.writeHead(502).end('{}');
    }
  });
  const namespace = `phase31:${randomUUID()}`;
  const env = { REDIS_REST_URL: await listen(rest), REDIS_REST_TOKEN: 'isolated-test', RATE_LIMIT_NAMESPACE: namespace,
    AGENT_POLL_INTERVAL_SECONDS: '5',
    ...(process.env.VPSHUB_PLAYWRIGHT_MODULE && { CORS_ORIGINS: 'http://localhost:5175,http://127.0.0.1:5191' }) };
  const before = { ...process.env };
  let app;
  try {
    Object.assign(process.env, env);
    ({ app } = await createApplication('standalone'));
    await app.listen(0, '127.0.0.1');
    const at = await app.getUrl();
    const db = app.get(Database);
    const queryKinds = [];
    db.$on('query', ({ query }) => queryKinds.push(query.trim().split(/\s/, 1)[0]));
    const post = (path, body, access) => call(path, { at, body, access, method: 'POST' });
    const user = async name => {
      assert.equal((await post('/auth/register', identity(name))).status, 201);
      return (await post('/auth/login', { identifier: name, password })).data.accessToken;
    };
    const owner = await user('file-owner');
    const other = await user('file-outsider');
    const created = await post('/servers', { name: 'Private file fixture' }, owner);
    const { id: serverId } = created.data.server;
    const path = '/servers/' + serverId;
    const tasks = path + '/files/tasks';
    const enrolled = (await post('/agent/register', { version: '0.3.0', registrationToken: created.data.enrollment.registrationToken })).data;
    const poll = version => post('/agent/tasks/poll', { version }, enrolled.credential);
    const queue = (action, input, requestId = randomUUID(), access = owner) => post(tasks, { action, input, requestId }, access);
    const get = (id, access = owner) => call(tasks + '/' + id, { at, access });
    assert.equal((await queue('FILE_ROOTS', {}, randomUUID(), other)).status, 404);
    assert.equal((await queue('FILE_ROOTS', {})).error.code, 'FILE_AGENT_UPGRADE_REQUIRED');
    assert.equal((await queue('FILE_READ', { root: 'workspace', path: '../private' })).status, 400);
    assert.equal((await queue('FILE_CREATE', { root: 'workspace', path: '', name: 'large', content: 'a'.repeat(2049) })).status, 400);
    const initial = (await poll('0.3.0')).data.task;
    assert.equal(initial.action, 'SYSTEM_INFO');
    assert.equal((await post('/agent/tasks/' + initial.id + '/result', {
      leaseToken: initial.leaseToken, status: 'FAILED', errorCode: 'COLLECTION_FAILED',
    }, enrolled.credential)).status, 200);
    assert.equal((await post('/agent/heartbeat', { version: '0.4.0' }, enrolled.credential)).status, 200);
    assert.equal((await call(path + '/agent', { at, access: owner })).data.fileManagerSupported, true);
    assert.equal((await call(path + '/agent', { at, access: owner })).data.advancedFileManagerSupported, false);
    assert.equal((await queue('FILE_EDIT', { root: 'workspace', path: 'file.txt' })).error.code, 'FILE_AGENT_UPGRADE_REQUIRED');
    await db.agents.update({ where: { id: enrolled.agentId }, data: { last_seen_at: new Date(Date.now() - 3_600_000) } });
    await db.servers.update({ where: { id: serverId }, data: { last_seen_at: new Date(Date.now() - 3_600_000) } });
    assert.equal((await queue('FILE_ROOTS', {})).error.code, 'AGENT_OFFLINE');
    await post('/agent/heartbeat', { version: '0.4.0' }, enrolled.credential);

    commands.length = 0;
    queryKinds.length = 0;
    const requestId = randomUUID();
    const input = { root: 'workspace', path: '.env' };
    const accepted = await queue('FILE_READ', input, requestId);
    assert.equal(accepted.status, 202);
    const { id } = accepted.data;
    const measure = (name) => ({ name, redis: commands.splice(0), sql: queryKinds.splice(0) });
    const measured = [measure('enqueue')];
    assert.equal((await queue('FILE_READ', input, requestId)).data.id, id);
    assert.equal((await queue('FILE_READ', { ...input, path: 'different' }, requestId)).error.code, 'FILE_REQUEST_CONFLICT');
    assert.equal((await get(id, other)).status, 404);
    assert.equal((await poll('0.3.0')).data.task, null);
    measure('reset');
    const claimed = await poll('0.4.0');
    assert.equal(claimed.headers.get('cache-control'), 'no-store');
    const lease = claimed.data.task;
    measured.push(measure('claim'));
    assert.equal(lease.id, id);
    assert.deepEqual(lease.payload, input);
    const resultRoute = '/agent/file-tasks/' + id + '/result';
    const content = 'isolated-content-' + 'x'.repeat(250 * 1024);
    const result = { entry: { name: '.env', path: '.env', size: content.length, modifiedAt: '2026-01-01T00:00:00Z',
      type: 'file', mode: '0600', owner: '1000', group: '1000', hidden: true, readable: true, writable: true }, content };
    const body = { status: 'SUCCESS', leaseToken: lease.leaseToken, result };
    assert.equal((await post(resultRoute, { ...body, leaseToken: randomUUID() }, enrolled.credential)).status, 409);
    assert.equal((await post('/agent/tasks/' + id + '/result', { ...body, result: {} }, enrolled.credential)).status, 409);
    assert.equal((await post(resultRoute, { ...body, result: { ...result, content: 'x'.repeat(256 * 1024 + 1) } }, enrolled.credential)).status, 400);
    const oversized = await fetch(at + '/api' + resultRoute, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(2 * 1024 * 1024) }) });
    assert.equal(oversized.status, 413);
    measure('reset');
    assert.equal((await post(resultRoute, body, enrolled.credential)).status, 200);
    measured.push(measure('result'));
    const readback = await get(id);
    assert.equal(readback.headers.get('cache-control'), 'no-store');
    assert.deepEqual(readback.data.result, result);
    measured.push(measure('status'));
    const row = await db.agent_tasks.findUnique({ where: { id } });
    assert.deepEqual(row.payload, {});
    assert.equal(row.result, null);
    const auditRows = await db.$queryRawUnsafe('SELECT to_jsonb(a) AS entry FROM audit_logs a WHERE to_jsonb(a)::text LIKE $1', '%' + id + '%');
    assert.ok(auditRows.length >= 2);
    assert.ok(!JSON.stringify(auditRows).includes('isolated-content-') && !JSON.stringify(auditRows).includes('.env'));
    const resultKey = `vpshub:file:${namespace}:${row.requested_by}:${serverId}:${id}:result`;
    const ttl = await redis.ttl(resultKey);
    assert.ok(ttl > 0 && ttl <= 180);
    await redis.expire(resultKey, 1);
    await new Promise(done => setTimeout(done, 1100));
    assert.equal((await get(id)).status, 410);
    const write = (await queue('FILE_CREATE', { root: 'workspace', path: '', name: 'once' })).data;
    assert.equal((await poll('0.4.0')).data.task.id, write.id);
    await db.agent_tasks.update({ where: { id: write.id }, data: { lease_expires_at: new Date(Date.now() - 1000) } });
    assert.equal((await poll('0.4.0')).data.task, null);
    assert.equal((await get(write.id)).data.error_message, 'FILE_WRITE_OUTCOME_UNKNOWN');
    assert.equal((await db.agent_tasks.findUnique({ where: { id: write.id } })).attempt_count, 1);
    const queued = (await queue('FILE_LIST', { root: 'workspace', path: '' })).data;
    await db.agent_tasks.update({ where: { id: queued.id }, data: { created_at: new Date(Date.now() - 3_600_000) } });
    assert.equal((await get(queued.id)).data.error_message, 'TASK_QUEUE_EXPIRED');

    await post('/agent/heartbeat', { version: '0.5.0' }, enrolled.credential);
    assert.equal((await call(path + '/agent', { at, access: owner })).data.advancedFileManagerSupported, true);
    const revision = 'a'.repeat(64);
    const saveBody = { ...input, revision, content: 'edit-content-' + 'x'.repeat(64 * 1024 - 13) };
    assert.equal((await queue('FILE_SAVE', { ...saveBody, revision: 'incorrect' })).status, 400);
    assert.equal((await queue('FILE_DELETE', { root: 'workspace', paths: [''] })).status, 400);
    const advancedIdempotency = randomUUID();
    const save = await queue('FILE_SAVE', saveBody, advancedIdempotency);
    assert.equal(save.status, 202);
    assert.equal((await queue('FILE_SAVE', saveBody, advancedIdempotency)).data.id, save.data.id);
    assert.equal((await poll('0.4.2')).data.task, null);
    const saveClaim = (await poll('0.5.0')).data.task;
    assert.equal(saveClaim.id, save.data.id);
    assert.deepEqual(saveClaim.payload, saveBody);
    const saveResult = '/agent/file-tasks/' + saveClaim.id + '/result';
    assert.equal((await post(saveResult, { status: 'SUCCESS', leaseToken: saveClaim.leaseToken, result: { content: 'must not persist' } }, enrolled.credential)).status, 400);
    assert.equal((await post(saveResult, { status: 'FAILED', leaseToken: saveClaim.leaseToken, errorCode: 'FILE_CHANGED' }, enrolled.credential)).status, 200);
    assert.equal((await get(saveClaim.id)).data.error_message, 'FILE_CHANGED');
    const advancedRow = await db.agent_tasks.findUnique({ where: { id: saveClaim.id } });
    assert.deepEqual(advancedRow.payload, {});
    assert.equal(advancedRow.result, null);
    assert.equal(advancedRow.attempt_count, 1);
    const writeTtl = await redis.ttl(`vpshub:file:${namespace}:${advancedRow.requested_by}:${serverId}:${saveClaim.id}:input`);
    assert.ok(writeTtl > 0 && writeTtl <= 720);
    const writeAudit = await db.auditLog.findMany({ where: { task_id: saveClaim.id }, select: { details: true } });
    assert.ok(writeAudit.length >= 2 && !JSON.stringify(writeAudit).includes('edit-content-'));
    const remove = await queue('FILE_DELETE', { root: 'workspace', paths: ['first', 'second'] });
    assert.equal((await poll('0.5.0')).data.task.id, remove.data.id);
    await db.agent_tasks.update({ where: { id: remove.data.id }, data: { lease_expires_at: new Date(Date.now() - 1000) } });
    assert.equal((await poll('0.5.0')).data.task, null);
    assert.equal((await get(remove.data.id)).data.error_message, 'FILE_WRITE_OUTCOME_UNKNOWN');
    assert.equal((await db.agent_tasks.findUnique({ where: { id: remove.data.id } })).attempt_count, 1);

    const archiveInput = { root: 'workspace', paths: ['.env', 'nested'], destination: 'backup.zip', format: 'zip' };
    assert.equal((await queue('FILE_ARCHIVE_CREATE', archiveInput)).error.code, 'FILE_AGENT_UPGRADE_REQUIRED');
    assert.equal((await post('/agent/heartbeat', { version: '0.6.0' }, enrolled.credential)).status, 200);
    assert.equal((await call(path + '/agent', { at, access: owner })).data.archiveManagerSupported, true);
    assert.equal((await queue('FILE_ARCHIVE_CREATE', { ...archiveInput, destination: '../backup.zip' })).status, 400);
    const queuedArchive = await queue('FILE_ARCHIVE_CREATE', archiveInput);
    assert.equal(queuedArchive.status, 202);
    const cancel = (id, access = owner) => call(tasks + '/' + id, { at, access, method: 'DELETE' });
    assert.equal((await cancel(queuedArchive.data.id, other)).status, 404);
    assert.equal((await cancel(queuedArchive.data.id)).status, 200);
    assert.equal((await get(queuedArchive.data.id)).data.status, 'CANCELLED');
    assert.equal((await poll('0.6.0')).data.task, null);

    const extract = await queue('FILE_ARCHIVE_EXTRACT', { root: 'workspace', path: 'existing.tgz', destination: 'unpacked' });
    assert.equal(extract.status, 202);
    assert.equal((await poll('0.5.2')).data.task, null);
    const archiveClaim = (await poll('0.6.0')).data.task;
    assert.equal(archiveClaim.id, extract.data.id);
    assert.equal(archiveClaim.timeoutSeconds, 900);
    assert.equal((await cancel(archiveClaim.id)).data.pending, true);
    const control = '/agent/file-tasks/' + archiveClaim.id + '/control';
    assert.equal((await post(control, { leaseToken: randomUUID() }, enrolled.credential)).status, 409);
    assert.equal((await post(control, { leaseToken: archiveClaim.leaseToken }, enrolled.credential)).data.cancel, true);
    assert.equal((await post('/agent/file-tasks/' + archiveClaim.id + '/result', {
      status: 'SUCCESS', leaseToken: archiveClaim.leaseToken, result: { count: 1 },
    }, enrolled.credential)).status, 200);
    assert.deepEqual((await get(archiveClaim.id)).data.result, { count: 1 });
    const dockerPath = path + '/docker/tasks';
    const dockerInput = { operation: 'overview' };
    const dockerQueue = (input, access = owner, requestId = randomUUID()) => post(dockerPath, { requestId, input }, access);
    assert.equal((await dockerQueue(dockerInput)).error.code, 'FILE_AGENT_UPGRADE_REQUIRED');
    assert.equal((await post('/agent/heartbeat', { version: '0.7.0' }, enrolled.credential)).status, 200);
    assert.equal((await call(path + '/agent', { at, access: owner })).data.dockerManagerAvailable, true);
    assert.equal((await dockerQueue(dockerInput, other)).status, 404);
    assert.equal((await dockerQueue({ operation: 'exec', kind: 'containers', command: 'id' })).status, 400);
    assert.equal((await dockerQueue({ operation: 'remove', kind: 'volumes', id: 'database' })).status, 400);
    assert.equal((await dockerQueue({ operation: 'create', kind: 'containers', config: { privileged: true } })).status, 400);
    const dockerRequestId = randomUUID();
    const queuedDocker = await dockerQueue(dockerInput, owner, dockerRequestId);
    assert.equal(queuedDocker.status, 202, JSON.stringify(queuedDocker.error));
    const secondVps = await post('/servers', { name: 'Other Docker VPS fixture' }, owner);
    assert.equal(secondVps.status, 201);
    const wrongServer = '/servers/' + secondVps.data.server.id + '/docker/tasks/' + queuedDocker.data.id;
    assert.equal((await call(wrongServer, { at, access: owner })).status, 404);
    assert.equal((await call(wrongServer, { at, access: owner, method: 'DELETE' })).status, 404);
    assert.equal((await dockerQueue(dockerInput, owner, dockerRequestId)).data.id, queuedDocker.data.id);
    assert.equal((await dockerQueue({ operation: 'disk' })).status, 429);
    assert.equal((await call(dockerPath + '/' + queuedDocker.data.id, { at, access: other })).status, 404);
    assert.equal((await get(queuedDocker.data.id)).status, 404);
    const claimedDocker = (await poll('0.7.0')).data.task;
    assert.equal(claimedDocker.id, queuedDocker.data.id);
    assert.equal(claimedDocker.action, 'DOCKER_READ');
    const dockerResult = { status: 'SUCCESS', leaseToken: claimedDocker.leaseToken,
      result: { status: 'running', socket: '/run/docker.sock' } };
    const dockerResultRoute = '/agent/file-tasks/' + claimedDocker.id + '/result';
    const progressRoute = '/agent/file-tasks/' + claimedDocker.id + '/control';
    const progress = [{ step: 'step-1', status: 'building', elapsedMs: 750 }];
    assert.equal((await post(progressRoute, { leaseToken: randomUUID(), progress }, enrolled.credential)).status, 409);
    assert.equal((await post(progressRoute, { leaseToken: claimedDocker.leaseToken,
      progress: [{ ...progress[0], log: 'raw host data' }] }, enrolled.credential)).status, 400);
    assert.equal((await post(progressRoute, { leaseToken: claimedDocker.leaseToken, progress }, enrolled.credential)).status, 200);
    assert.deepEqual((await call(dockerPath + '/' + claimedDocker.id, { at, access: owner })).data.progress, progress);
    assert.equal((await post(dockerResultRoute, { ...dockerResult, leaseToken: randomUUID() }, enrolled.credential)).status, 409);
    assert.equal((await post(dockerResultRoute, dockerResult, enrolled.credential)).status, 200);
    const received = await call(dockerPath + '/' + queuedDocker.data.id, { at, access: owner });
    assert.deepEqual(received.data.result, dockerResult.result);
    assert.deepEqual(received.data.progress, progress);
    assert.equal(received.headers.get('cache-control'), 'no-store');
    const pendingDocker = await dockerQueue({ operation: 'remove', kind: 'volumes', id: 'unused-fixture', confirm: true });
    assert.equal(pendingDocker.status, 202);
    const dockerCancel = await call(dockerPath + '/' + pendingDocker.data.id, { at, access: owner, method: 'DELETE' });
    assert.equal(dockerCancel.status, 200);
    assert.equal((await poll('0.7.0')).data.task, null);
    const interruptedDocker = await dockerQueue({ operation:'compose-redeploy', kind:'compose', confirm:true,
      config:{ root:'workspace', files:['app/compose.yaml'], service:'backend' } });
    assert.equal(interruptedDocker.status, 202);
    const activeDocker = (await poll('0.7.0')).data.task;
    assert.equal(activeDocker.id, interruptedDocker.data.id);
    await db.agent_tasks.update({ where:{ id:activeDocker.id }, data:{ lease_expires_at:new Date(Date.now()-1000) } });
    assert.equal((await poll('0.7.0')).data.task, null);
    const interruptedResult = await call(dockerPath + '/' + activeDocker.id, { at, access: owner });
    assert.equal(interruptedResult.data.status, 'TIMEOUT');
    assert.equal(interruptedResult.data.error_message, 'DOCKER_OUTCOME_UNKNOWN');
    assert.equal((await db.agent_tasks.findUnique({ where:{ id:activeDocker.id } })).attempt_count, 1);
    await db.servers.update({ where: { id: serverId }, data: { status: 'DISABLED' } });
    assert.equal((await queue('FILE_ROOTS', {})).error.code, 'AGENT_UNAVAILABLE');
    if (process.env.VPSHUB_FILE_BENCHMARK === '1') console.log('File Manager operation commands', JSON.stringify(measured));
    if (process.env.VPSHUB_FILE_LINUX === '1' || process.env.VPSHUB_FILE_R2_E2E === '1') {
      await exerciseLinuxFileManager({ app, at, call, access: owner, password });
    }
    if (process.env.VPSHUB_DOCKER_LINUX === '1') {
      await exerciseLinuxDockerManager({ app, at, call, access: owner });
    }
    if (process.env.VPSHUB_COMPOSE_R2 === '1') {
      await exerciseComposeR2({ app, at, call, access: owner });
    }
  } finally {
    for (const key of Object.keys(env)) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
    if (app) await app.close();
    await new Promise(done => rest.close(done));
    await redis.quit();
  }
}

module.exports = { fileManagerFixture };
