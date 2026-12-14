const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { setTimeout: wait } = require('node:timers/promises');
const { createClient } = require('redis');

async function worker() {
  const storage = require('../dist/src/modules/fleet/r2-storage.js');
  const LocalStorage = storage.R2Storage;
  storage.R2Storage = class extends LocalStorage {
    constructor(config) {
      super({ ...config, endpoint: process.env.CLEANUP_TEST_BUCKET_URL });
    }
  };
  const { FleetService } = require('../dist/src/modules/fleet/fleet.service.js');
  const prototype = FleetService.prototype;
  if (process.env.CLEANUP_TEST_HOOK === 'after-commit') {
    const original = prototype.processDeletedServerCleanup;
    prototype.processDeletedServerCleanup = function (id) {
      if (!id) return original.call(this, id);
      process.send({ hook: 'committed', id });
      return new Promise(() => {});
    };
  } else if (process.env.CLEANUP_TEST_HOOK === 'before-cache-write') {
    const original = prototype.rememberAgent;
    prototype.rememberAgent = async function (...args) {
      process.send({ hook: 'remember' });
      await once(process, 'message');
      return original.apply(this, args);
    };
  }
  const handler = process.env.CLEANUP_TEST_RUNTIME === 'standalone'
    ? (await require('../dist/src/bootstrap/application.js').createApplication('standalone')).server
    : require('../dist/api/index.js').default;
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.send({ port: server.address().port });
}

async function testDeletedServerCleanup({ call, db, identity, listen, password }) {
  const redis = createClient({ url: 'redis://127.0.0.1:56379', socket: { reconnectStrategy: false } });
  redis.on('error', () => {});
  await redis.connect();

  const namespace = 'vpshub:cleanup-test:' + randomUUID();
  const secret = randomUUID();
  const expected = { Authorization: 'Bearer ' + secret };
  const objects = new Set();
  const uploads = new Set();
  const processes = new Set();
  let redisDown = false;
  let s3Response = 'ok';
  let heldDelete;
  let requests = 0;

  const rest = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    try {
      if (redisDown) throw new Error('Injected Redis outage');
      const command = JSON.parse(Buffer.concat(chunks));
      const send = async item => ({ result: await redis.sendCommand(item.map(String)) });
      response.end(JSON.stringify(request.url === '/pipeline' ? await Promise.all(command.map(send)) : await send(command)));
    } catch {
      response.writeHead(503).end('{}');
    }
  });
  const bucket = createServer(async (request, response) => {
    requests++;
    const url = new URL(request.url, 'http://127.0.0.1');
    const prefix = url.searchParams.get('prefix') ?? '';
    response.setHeader('Content-Type', 'application/xml');
    if (s3Response === 'down') return response.writeHead(503).end('<Error><Code>ServiceUnavailable</Code></Error>');
    if (url.searchParams.has('uploads')) {
      const found = [...uploads].filter(key => key.startsWith(prefix));
      return response.end('<ListMultipartUploadsResult>' + found.map(key =>
        '<Upload><Key>' + key + '</Key><UploadId>local-upload</UploadId></Upload>').join('') + '</ListMultipartUploadsResult>');
    }
    if (url.searchParams.has('uploadId')) {
      uploads.delete(url.pathname.slice('/cleanup-fixture/'.length));
      return response.writeHead(204).end();
    }
    if (url.searchParams.has('list-type')) {
      const found = [...objects].filter(key => key.startsWith(prefix));
      return response.end('<ListBucketResult>' + found.map(key => '<Contents><Key>' + key + '</Key></Contents>').join('') + '</ListBucketResult>');
    }
    assert.ok(url.searchParams.has('delete'));
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (s3Response === 'hold') { heldDelete(); return; }
    for (const [, key] of Buffer.concat(chunks).toString().matchAll(/<Key>(.*?)<\/Key>/g)) objects.delete(key);
    response.end('<DeleteResult/>');
  });

  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  async function due(log, { endR2SigningWindow = false } = {}) {
    const details = structuredClone(log.details);
    details.cleanupNextAt = 0;
    for (const step of Object.values(details.cleanup)) step.dueAt = 0;
    if (endR2SigningWindow && details.cleanup.r2) details.cleanup.r2.verifyAfter = 0;
    await db.auditLog.update({ where: { id: log.id }, data: { details } });
  }
  const audit = server => db.auditLog.findFirstOrThrow({ where: { resource_id: server.id, action: 'SERVER_DELETED' } });

  try {
    const redisURL = await listen(rest);
    const s3URL = await listen(bucket);
    async function start(hook = '', runtime = 'vercel') {
      const child = fork(__filename, ['worker'], { env: {
        ...process.env, AGENT_TRANSPORT: 'redis', REDIS_REST_URL: redisURL, REDIS_REST_TOKEN: 'local-only',
        RATE_LIMIT_NAMESPACE: namespace, CRON_SECRET: secret, CLEANUP_TEST_HOOK: hook, CLEANUP_TEST_RUNTIME: runtime,
        CLEANUP_TEST_BUCKET_URL: s3URL, FILE_TRANSFER_R2_ENDPOINT: 'https://' + 'a'.repeat(32) + '.r2.cloudflarestorage.com',
        FILE_TRANSFER_R2_BUCKET: 'cleanup-fixture', FILE_TRANSFER_R2_ACCESS_KEY_ID: 'local',
        FILE_TRANSFER_R2_SECRET_ACCESS_KEY: 'local',
      }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      processes.add(child);
      const [message] = await once(child, 'message');
      assert.ok(message.port);
      const at = 'http://127.0.0.1:' + message.port;
      const cron = (headers = expected) => fetch(at + '/api/index?__hacore_path=internal/server-cleanup', {
        headers, signal: AbortSignal.timeout(12_000),
      });
      return { child, at, cron };
    }
    const begin = await start('after-commit');
    const post = (at, path, body, access) => call(path, { at, method: 'POST', body, access });
    const deleteServer = (at, server, access) => call('/servers/' + server.id + '/permanent', { at, method: 'DELETE', access });
    const makeUser = async name => {
      assert.equal((await post(begin.at, '/auth/register', identity(name))).status, 201);
      const auth = await post(begin.at, '/auth/login', { identifier: name, password });
      return auth.data.accessToken;
    };
    const access = await makeUser('cleanup-owner');
    const otherAccess = await makeUser('cleanup-neighbor');
    const seed = async (label, owner) => {
      const creation = (await post(begin.at, '/servers', { name: label }, owner)).data;
      const server = creation.server;
      const registration = await post(begin.at, '/agent/register', { registrationToken: creation.enrollment.registrationToken, version: '0.2.1' });
      const credential = registration.data.credential;
      const hash = createHash('sha256').update(credential).digest('hex');
      const key = 'vpshub:agent:' + namespace + ':' + hash;
      const file = 'vpshub:file:' + namespace + ':' + server.user_id + ':' + server.id + ':' + randomUUID() + ':progress';
      await redis.set(file, 'fixture', { EX: 180 });
      const upload = 'vpshub-transfers/' + server.id + '/' + randomUUID();
      const object = 'vpshub-transfers/' + server.id + '/' + randomUUID();
      uploads.add(upload);
      objects.add(object);
      return { ...server, key, file, upload, object, credential };
    };
    const target = await seed('Deleted server', access);
    const survivor = await seed('Other owner server', otherAccess);
    const old = await start('before-cache-write');
    const oldHook = once(old.child, 'message');
    const oldHeartbeat = post(old.at, '/agent/heartbeat', { version: '0.2.1' }, target.credential);
    assert.equal((await oldHook)[0].hook, 'remember');

    redisDown = true;
    s3Response = 'down';
    const committed = once(begin.child, 'message');
    const interrupted = deleteServer(begin.at, target, access).catch(error => error);
    assert.equal((await committed)[0].hook, 'committed');
    assert.equal(await db.servers.count({ where: { id: target.id } }), 0);
    assert.deepEqual(Object.keys((await audit(target)).details.cleanup).sort(), ['r2', 'redis']);
    assert.equal(requests, 0);
    await stop(begin.child);
    assert.ok(await interrupted instanceof Error);
    old.child.send('resume');
    assert.equal((await oldHeartbeat).status, 401);
    await stop(old.child);

    const failed = await start();
    assert.equal((await failed.cron({})).status, 401);
    assert.equal((await failed.cron({ Authorization: 'Bearer wrong' })).status, 401);
    assert.deepEqual(await (await failed.cron()).json(), { processed: 1 });
    const first = await audit(target);
    assert.equal(first.details.cleanup.redis.attempts, 1);
    assert.equal(first.details.cleanup.r2.attempts, 1);
    assert.ok(first.details.cleanupNextAt > Date.now());
    assert.deepEqual(await (await failed.cron()).json(), { processed: 0 });
    await stop(failed.child);

    await due(first);
    const failedAgain = await start();
    assert.deepEqual(await (await failedAgain.cron()).json(), { processed: 1 });
    const second = await audit(target);
    assert.equal(second.details.cleanup.redis.attempts, 2);
    assert.equal(second.details.cleanup.r2.attempts, 2);
    assert.ok(second.details.cleanupNextAt > Date.now() + 15_000);
    await stop(failedAgain.child);

    await due(second);
    redisDown = false;
    const redisOnly = await start();
    assert.deepEqual(await (await redisOnly.cron()).json(), { processed: 1 });
    const partial = await audit(target);
    assert.deepEqual(Object.keys(partial.details.cleanup), ['r2']);
    assert.equal(await redis.get(target.file), null);
    assert.deepEqual(await redis.hGetAll(target.key), { revoked: '1' });
    assert.equal((await post(redisOnly.at, '/agent/tasks/poll', {}, target.credential)).status, 401);

    await due(partial);
    s3Response = 'hold';
    const halfway = new Promise(resolve => { heldDelete = resolve; });
    const busy = redisOnly.cron().catch(error => error);
    await Promise.race([halfway, wait(8000).then(() => { throw new Error('R2 cleanup never reached delete'); })]);
    assert.ok(!uploads.has(target.upload));
    assert.ok(objects.has(target.object));
    const contender = await start();
    assert.deepEqual(await (await contender.cron()).json(), { processed: 0 });
    await stop(redisOnly.child);
    assert.ok(await busy instanceof Error);
    assert.ok((await audit(target)).details.cleanup.r2);

    s3Response = 'ok';
    assert.deepEqual(await (await contender.cron()).json(), { processed: 1 });
    const verification = await audit(target);
    assert.ok(verification.details.cleanup.r2.verifyAfter > Date.now() + 1_200_000);
    assert.ok(!objects.has(target.object) && !uploads.has(target.upload));
    objects.add(target.object); // A PUT authorized before database commit may finish after the first sweep.
    assert.deepEqual(await (await contender.cron()).json(), { processed: 0 });
    await stop(contender.child);

    await due(verification, { endR2SigningWindow: true });
    // A standalone restart also drains ready work automatically, without the internal cron route.
    const final = await start('', 'standalone');
    const deadline = Date.now() + 6000;
    while ((await audit(target)).details.cleanup && Date.now() < deadline) await wait(50);
    assert.equal((await audit(target)).details.cleanup, undefined);
    const afterRestart = await start();
    assert.deepEqual(await (await afterRestart.cron()).json(), { processed: 0 });
    assert.ok(!objects.has(target.object) && !uploads.has(target.upload));
    assert.ok(objects.has(survivor.object) && uploads.has(survivor.upload));
    assert.equal(await redis.get(survivor.file), 'fixture');
    assert.equal((await post(final.at, '/agent/heartbeat', { version: '0.2.1' }, survivor.credential)).status, 200);
    assert.equal(await db.servers.count({ where: { id: survivor.id } }), 1);
  } finally {
    for (const child of processes) await stop(child);
    for (const server of [rest, bucket]) {
      server.closeAllConnections();
      if (server.listening) await new Promise(done => server.close(done));
    }
    await redis.quit();
  }
}

if (process.argv[2] === 'worker') worker().catch(error => { console.error(error); process.exit(1); });
module.exports = { testDeletedServerCleanup };

