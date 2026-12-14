const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { createServer: httpServer } = require('node:http');
const { createServer: tlsServer } = require('node:https');
const { resolve } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { promisify } = require('node:util');

const docker = (...args) => promisify(execFile)('docker', args, { timeout: 30_000 });
const key = 'vpshub-e2e-api';
const secret = 'e2e-api-secret-only-local';

async function until(check, timeout = 18_000, interval = 70) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await wait(interval);
  } while (Date.now() < deadline);
  throw new Error('Condition timed out: ' + check.name);
}

function quantiles(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  assert.ok(sorted.length);
  return [0.5, 0.95, 0.99].map(p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2)));
}

async function checkMqtt({ createApplication, call, listen, db, password }) {
  const { connectAsync } = require('mqtt');
  const { createClient } = require('redis');
  const { MqttBroker } = require('../dist/src/modules/fleet/mqtt-broker.js');
  const { FleetService } = require('../dist/src/modules/fleet/fleet.service.js');
  const current = process.env.VPSHUB_MQTT_FIXTURE === 'current';
  const dualOutage = process.env.VPSHUB_MQTT_DUAL_OUTAGE === '1';
  const broker = current ? 'vpshub-mqtt-broker-current-test' : 'vpshub-mqtt-broker-test';
  const network = current ? 'vpshub-mqtt-e2e-current' : 'vpshub-mqtt-e2e';
  const api = 'http://127.0.0.1:' + (current ? 59083 : 58083) + '/api/v5';
  const mqttUrl = 'mqtts://127.0.0.1:' + (current ? 59883 : 58883);
  const directory = resolve(__dirname, '../.test-db/mqtt-broker');
  const ca = await readFile(resolve(directory, 'ca.pem'));
  const redis = createClient({ url: 'redis://127.0.0.1:56379', socket: { reconnectStrategy: false } });
  redis.on('error', () => {});
  let redisDown = false;
  const rest = httpServer(async (incoming, response) => {
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    try {
      if (redisDown) throw new Error('simulated Redis outage');
      const command = JSON.parse(Buffer.concat(chunks));
      const send = async item => ({ result: await redis.sendCommand(item.map(String)) });
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(incoming.url === '/pipeline' ? await Promise.all(command.map(send)) : await send(command)));
    } catch {
      response.statusCode = 503;
      response.end('{}');
    }
  });
  const suffix = randomBytes(5).toString('hex');
  const variables = {
    AGENT_TRANSPORT: 'mqtt', MQTT_API_BASE_URL: api, MQTT_API_KEY: key, MQTT_API_SECRET: secret,
    MQTT_BROKER_URL: 'tls://mqtt-broker:8883', MQTT_TOPIC_PREFIX: 'vpshub/v1/e2e-' + suffix,
    MQTT_KEEPALIVE_SECONDS: '60', MQTT_RECONCILE_SECONDS: '1800', MQTT_FALLBACK_SECONDS: '2',
    REDIS_REST_TOKEN: 'local-fixture', RATE_LIMIT_NAMESPACE: 'vpshub:mqtt-e2e:' + suffix,
    REDIS_REST_URL: await listen(rest),
  };
  const prior = Object.fromEntries(Object.keys(variables).map(k => [k, process.env[k]]));
  const name = 'vpshub-agent-mqtt-' + suffix;
  let app, wire, probe, volume, running, brokerStopped;
  const registrationToken = server => server.enrollment.registrationToken;
  const sendBroker = body => fetch(api + '/publish', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64') },
    body: JSON.stringify(body) });
  try {
    await redis.connect();
    Object.assign(process.env, variables);
    ({ app } = await createApplication('standalone'));
    await app.listen(0, '127.0.0.1');
    const at = await app.getUrl();
    wire = tlsServer({ key: await readFile(resolve(directory, 'key.pem')), cert: ca }, app.getHttpAdapter().getInstance());
    wire.listen(0, '0.0.0.0');
    await once(wire, 'listening');
    const nameOfOwner = 'mqtt-' + suffix;
    assert.equal((await call('/auth/register', { at, method: 'POST', body: {
      username: nameOfOwner, email: nameOfOwner + '@example.test', fullName: 'MQTT test owner', password, confirmPassword: password,
    } })).status, 201);
    const access = (await call('/auth/login', { at, method: 'POST', body: { identifier: nameOfOwner, password } })).data.accessToken;
    const asOwner = (path, method, body) => call(path, { at, access, method, body });
    const asAgent = (path, access, body) => call('/agent' + path, { at, access, method: 'POST', body });
    const create = async (label) => {
      const made = await asOwner('/servers', 'POST', { name: label });
      assert.equal(made.status, 201);
      return made.data;
    };
    const another = await create('MQTT ACL probe');
    const enrolled = (await asAgent('/register', undefined, { registrationToken: registrationToken(another), version: '0.2.0' })).data;
    const reply = await asAgent('/mqtt-credentials', enrolled.credential, {});
    assert.equal(reply.status, 200, reply.error?.code);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const cfg = reply.data;
    const options = { protocolVersion: 5, clientId: cfg.clientId, username: cfg.username,
      password: cfg.password, ca, reconnectPeriod: 0, connectTimeout: 2600 };
    probe = await connectAsync(mqttUrl, options);
    probe.on('error', () => {});
    assert.equal((await probe.subscribeAsync(cfg.topic, { qos: 1 }))[0].qos, 1);
    const unrelated = cfg.topic.replace(enrolled.agentId, randomUUID());
    for (const filter of [unrelated, variables.MQTT_TOPIC_PREFIX + '/agents/+/wake', '#']) {
      const result = await probe.subscribeAsync(filter, { qos: 1 }).catch(error => error);
      assert.ok(result instanceof Error || result[0].qos >= 128);
    }
    const unauthorizedPublication = await probe.publishAsync(cfg.topic, '{}', { qos: 1 }).catch(error => error);
    assert.ok(unauthorizedPublication instanceof Error || unauthorizedPublication?.reasonCode >= 128);
    await assert.rejects(connectAsync(mqttUrl, { ...options, clientId: cfg.clientId + '-other' }));
    const rotated = await asAgent('/mqtt-credentials', enrolled.credential, {});
    assert.equal(rotated.status, 200);
    assert.ok(rotated.data.password !== cfg.password);
    await assert.rejects(connectAsync(mqttUrl, options));
    const concurrent = await Promise.all([1, 2].map(() => asAgent('/tasks/poll', enrolled.credential, { mode: 'claim' })));
    assert.ok(concurrent.every(item => item.status === 200));
    assert.equal(concurrent.filter(item => item.data.task?.action === 'SYSTEM_INFO').length, 1);
    const revoked = await asOwner('/servers/' + another.server.id + '/agent/revoke', 'POST');
    assert.equal(revoked.status, 200);
    assert.ok([401, 403].includes((await asAgent('/mqtt-credentials', enrolled.credential, {})).status));
    await assert.rejects(connectAsync(mqttUrl, { ...options, password: rotated.data.password }));

    const made = await create('MQTT Linux binary');
    const path = '/servers/' + made.server.id;
    await docker('volume', 'create', name);
    volume = true;
    const runtime = ['--network', network,
      '--mount', 'type=bind,source=' + directory + ',target=/tls,readonly',
      '--mount', 'type=bind,source=' + resolve(__dirname, process.env.VPSHUB_MQTT_BINARY_DIR ?? '../../agent/dist') + ',target=/artifacts,readonly',
      '--mount', 'type=volume,source=' + name + ',target=/state', '-e', 'SSL_CERT_FILE=/tls/ca.pem',
      '-e', 'VPSHUB_AGENT_LOG_LEVEL=debug', 'golang:1.25-bookworm', '/artifacts/vpshub-agent-linux-amd64'];
    const agent = ['--backend', 'https://host.docker.internal:' + wire.address().port, '--identity', '/state/identity.json'];
    const registration = spawn('docker', ['run', '--rm', '-i', ...runtime, 'register', ...agent], { stdio: ['pipe', 'ignore', 'inherit'] });
    registration.stdin.end(registrationToken(made) + '\n');
    assert.equal((await once(registration, 'exit'))[0], 0);
    const start = async () => {
      await docker('run', '--name', name, '-d', ...runtime, 'run', ...agent);
      running = true;
    };
    const stop = async () => {
      await docker('stop', '--time', '8', name);
      const { stdout } = await docker('inspect', '--format', '{{.State.ExitCode}}', name);
      await docker('rm', name);
      running = false;
      assert.equal(stdout.trim(), '0', 'Agent did not exit cleanly on SIGTERM');
    };
    const events = async () => (await docker('logs', name)).stderr.split(/\r?\n/)
      .filter(line => line.startsWith('{')).map(line => JSON.parse(line));
    const online = async () => (await asOwner(path)).data.observedTransport === 'MQTT';
    const completed = async (id) => until(async function taskSucceeded() {
      const task = (await asOwner(path + '/tasks/' + id)).data;
      return task?.status === 'SUCCESS' && task;
    });
    const fleet = app.get(FleetService);
    const adapter = app.get(MqttBroker);
    const deleting = await create('Permanent MQTT deletion');
    const deletingPath = '/servers/' + deleting.server.id;
    const deletionAgent = (await asAgent('/register', undefined,
      { registrationToken: registrationToken(deleting), version: '0.2.0' })).data;
    const deletionCredentials = (await asAgent('/mqtt-credentials', deletionAgent.credential, {})).data;
    const deletionOptions = { ...options, clientId: deletionCredentials.clientId,
      username: deletionCredentials.username, password: deletionCredentials.password };
    const deletionProbe = await connectAsync(mqttUrl, deletionOptions);
    deletionProbe.on('error', () => {});
    try {
      assert.equal((await deletionProbe.subscribeAsync(deletionCredentials.topic, { qos: 1 }))[0].qos, 1);
      const requestBroker = adapter.request;
      adapter.request = async () => { throw new Error('Broker management API unavailable'); };
      try {
        assert.equal((await asOwner(deletingPath + '/permanent', 'DELETE')).status, 200);
        assert.equal((await asAgent('/mqtt-credentials', deletionAgent.credential, {})).status, 401);
        assert.equal((await asAgent('/tasks/poll', deletionAgent.credential, { mode: 'claim' })).status, 401);
        const audit = await db().auditLog.findFirst({ where: { resource_id: deleting.server.id, action: 'SERVER_DELETED' } });
        assert.equal(audit.details.cleanup.mqtt.attempts, 1);
        assert.equal(audit.details.cleanup.redis, undefined);
        assert.ok(audit.details.cleanupNextAt > Date.now());
      } finally {
        adapter.request = requestBroker;
      }
      const closed = once(deletionProbe, 'close');
      const auditLog = await db().auditLog.findFirst({ where: { resource_id: deleting.server.id, action: 'SERVER_DELETED' } });
      const details = auditLog.details;
      details.cleanup.mqtt.dueAt = details.cleanupNextAt = 0;
      await db().auditLog.update({ where: { id: auditLog.id }, data: { details } });
      await fleet.runDeletedServerCleanup();
      await Promise.race([closed, wait(4000).then(() => { throw new Error('Deleted MQTT session stayed connected'); })]);
      await assert.rejects(connectAsync(mqttUrl, deletionOptions));
      const audit = await db().auditLog.findFirst({ where: { resource_id: deleting.server.id, action: 'SERVER_DELETED' } });
      assert.equal(audit.details.cleanup, undefined);
    } finally {
      await deletionProbe.endAsync(true);
    }
    const claim = fleet.mqttClaim.bind(fleet);
    let claims = 0;
    fleet.mqttClaim = (...args) => { claims++; return claim(...args); };
    const publish = adapter.publish.bind(adapter);
    let committed = 0;
    let suppressWake = false;
    let countInitialTasks = true;
    adapter.publish = async agentId => {
      if (countInitialTasks) assert.equal(await db().agent_tasks.count({ where: { agent_id: agentId } }), committed + 2);
      committed++;
      if (suppressWake) return false;
      return publish(agentId);
    };
    const issue = async (action) => {
      const queued = await asOwner(path + '/refresh', 'POST', { action });
      assert.equal(queued.status, 202);
      return queued.data.id;
    };
    await start();
    await until(online);
    const first = (await asOwner(path + '/tasks')).data.items.find(task => task.action === 'SYSTEM_INFO');
    assert.ok(first);
    await completed(first.id);
    for (const action of ['GET_METRICS', 'LIST_PROCESSES', 'LIST_PORTS', 'DETECT_SOFTWARE']) await completed(await issue(action));
    const latency = [];
    const offset = (await events()).length;
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      await completed(await issue('GET_METRICS'));
      latency.push(performance.now() - begin);
    }
    const samples = (await events()).slice(offset);
    for (const [field, label] of [['wake_age_ms','wake'], ['claim_ms','claim'], ['execution_ms','execute'], ['submit_ms','submit']]) {
      const values = samples.flatMap(event => typeof event[field] === 'number' ? [event[field]] : []);
      console.log('MQTT benchmark ' + label, { n: values.length, ms: quantiles(values) });
    }
    console.log('MQTT benchmark enqueue to observed completion', { n: latency.length, ms: quantiles(latency) });
    assert.equal(committed, 24);
    countInitialTasks = false;
    if (process.env.VPSHUB_MQTT_FILE_CHECK === '1') {
      const before = claims;
      const queued = await asOwner(path + '/files/tasks', 'POST', { action: 'FILE_ROOTS', input: {}, requestId: randomUUID() });
      assert.equal(queued.status, 202);
      await completed(queued.data.id);
      assert.deepEqual((await asOwner(path + '/files/tasks/' + queued.data.id)).data.result, { roots: [] });
      assert.ok(claims > before);
      assert.equal(await online(), true);
    }

    const agentRow = await db().agents.findFirstOrThrow({ where: { server_id: made.server.id } });
    const wakeTopic = variables.MQTT_TOPIC_PREFIX + '/agents/' + agentRow.id + '/wake';
    const payload = JSON.stringify({ eventId: randomUUID(), eventType: 'task.ready', timestamp: new Date().toISOString() });
    const beforeDuplicate = (await events()).filter(e => e.msg === 'mqtt wake').length;
    for (let i = 0; i < 2; i++) assert.equal((await sendBroker({ topic: wakeTopic, qos: 1, retain: false, payload })).status, 200);
    await until(async function duplicateReceived() {
      return (await events()).filter(e => e.msg === 'mqtt wake').length === beforeDuplicate + 1;
    });
    await wait(250);
    assert.equal((await events()).filter(e => e.msg === 'mqtt wake').length, beforeDuplicate + 1);

    await docker('stop', '--time', '5', broker);
    brokerStopped = true;
    await until(async function brokerUnavailable() {
      const data = (await asOwner(path)).data;
      return data.observedTransport !== 'MQTT' && ['ONLINE', 'UNKNOWN'].includes(data.connectionStatus);
    });
    await completed(await issue('GET_METRICS'));
    assert.equal((await asOwner(path)).data.observedTransport, 'REDIS');
    assert.ok((await events()).some(e => e.msg === 'MQTT fallback check'));
    redisDown = true;
    const pending = await issue('LIST_PORTS');
    if (dualOutage) {
      await until(async function redisBackoff() {
        return (await events()).some(e => e.msg === 'MQTT transport recovery' && e.retry_seconds >= 360);
      });
      await until(async function postgresFallbackFinished() {
        const task = (await asOwner(path + '/tasks/' + pending)).data;
        return task?.status === 'SUCCESS';
      }, 420_000, 1000);
      console.log('MQTT + Redis outage recovered queued task through PostgreSQL');
    }
    await docker('start', broker);
    brokerStopped = false;
    // Broker retries back off to 5 minutes with jitter after a prolonged outage.
    await until(online, dualOutage ? 350_000 : 40_000, dualOutage ? 500 : 70);
    await completed(pending);
    redisDown = false;

    const setCachedReconciliation = async seconds => docker('run', '--rm', '--network', 'none',
      '--mount', 'type=volume,source=' + name + ',target=/state', 'node:24-bookworm-slim', 'node', '-e',
      'const fs=require("node:fs");const file="/state/mqtt.json";if((fs.statSync(file).mode&0o777)!==0o600)process.exit(1);const data=JSON.parse(fs.readFileSync(file));data.reconcileSeconds=Number(process.argv[1]);fs.writeFileSync(file, JSON.stringify(data));',
      String(seconds));
    await stop();
    await setCachedReconciliation(3);
    const provision = adapter.provision.bind(adapter);
    let provisionsAfterRestart = 0;
    adapter.provision = (...args) => { provisionsAfterRestart++; return provision(...args); };
    await start();
    await until(online);
    assert.equal(provisionsAfterRestart, 0, 'Agent restart should reuse the existing MQTT credential');
    suppressWake = true;
    await completed(await issue('LIST_PROCESSES'));
    const whileStopped = await issue('GET_METRICS');
    await stop();
    suppressWake = false;
    await setCachedReconciliation(1800);
    adapter.provision = provision;
    await start();
    await until(online, 25_000);
    await completed(whileStopped);

    if (dualOutage) {
      await docker('network', 'disconnect', network, name);
      const disconnected = await issue('GET_METRICS');
      await docker('network', 'connect', network, name);
      await until(async function networkRecovered() {
        const task = (await asOwner(path + '/tasks/' + disconnected)).data;
        return task?.status === 'SUCCESS';
      }, 100_000, 500);
      console.log('MQTT Agent recovered after Docker network disconnect and reconnect');
    }

    const readIdle = async () => {
      const { stdout } = await docker('exec', name, 'sh', '-c', 'cat /proc/1/stat; cat /proc/1/status; cat /proc/net/dev');
      const fields = stdout.slice(stdout.indexOf(')') + 2).split(' ');
      const nic = stdout.split('\n').find(line => /eth0:/.test(line)).split(':')[1].trim().split(/\s+/).map(Number);
      return { ticks: Number(fields[11]) + Number(fields[12]), rssKiB: Number(stdout.match(/VmRSS:\s+(\d+)/)[1]),
        rx: nic[0], tx: nic[8], claims };
    };
    await wait(1000);
    const from = await readIdle(), seconds = Number(process.env.VPSHUB_MQTT_IDLE_SECONDS ?? 30);
    await wait(seconds * 1000);
    const to = await readIdle();
    console.log('MQTT idle measured', { seconds, from, to });
    assert.ok(to.claims - from.claims <= Math.ceil(seconds / 1800));
    await stop();
  } finally {
    if (probe) await probe.endAsync(true);
    if (brokerStopped) await docker('start', broker);
    if (running) await docker('rm', '--force', name);
    if (volume) await docker('volume', 'rm', name);
    if (wire) await new Promise(done => wire.close(done));
    if (app) await app.close();
    if (redis.isOpen) await redis.close();
    await new Promise(done => rest.close(done));
    for (const [k, v] of Object.entries(prior)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

module.exports = { checkMqtt };
