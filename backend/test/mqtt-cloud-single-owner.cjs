const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { createServer } = require('node:https');
const { resolve } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { promisify } = require('node:util');

const docker = (...args) => promisify(execFile)('docker', args, { timeout: 30_000 });

async function eventually(check, timeout = 20_000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await wait(200);
  } while (Date.now() < end);
  throw new Error('Timed out: ' + check.name);
}

async function checkCloudMqtt({ createApplication, call, identity, password, cloud }) {
  const { connectAsync } = require('mqtt');
  const { MqttBroker } = require('../dist/src/modules/fleet/mqtt-broker.js');
  const { FleetService } = require('../dist/src/modules/fleet/fleet.service.js');
  for (const key of ['MQTT_API_BASE_URL', 'MQTT_BROKER_URL', 'REDIS_REST_URL']) {
    assert.ok(URL.canParse(cloud[key]), 'Invalid URL configuration: ' + key);
    const url = new URL(cloud[key]);
    const suffix = key.startsWith('MQTT') ? '.emqxsl.com' : '.upstash.io';
    assert.ok(url.hostname.endsWith(suffix) && !url.username && !url.password && !url.hash && !url.search);
  }
  assert.ok(cloud.MQTT_API_KEY && cloud.MQTT_API_SECRET && cloud.REDIS_REST_TOKEN);
  const suffix = randomBytes(5).toString('hex');
  const name = 'vpshub-single-owner-agent-' + suffix;
  const tls = resolve(__dirname, '../.test-db/mqtt-broker');
  const ca = await readFile(resolve(tls, 'ca.pem'));
  const selected = {
    ...cloud, AGENT_TRANSPORT: 'mqtt', MQTT_SERVERLESS_SINGLE_OWNER: 'true',
    MQTT_TOPIC_PREFIX: 'vpshub/v1/cloud-' + suffix, MQTT_RECONCILE_SECONDS: '300',
    RATE_LIMIT_NAMESPACE: 'vpshub:single-owner-e2e:' + suffix,
  };
  const prior = Object.fromEntries(Object.keys(selected).map(k => [k, process.env[k]]));
  Object.assign(process.env, selected);
  const management = cloud.MQTT_API_BASE_URL.replace(/\/$/, '');
  const authHeader = 'Basic ' + Buffer.from(cloud.MQTT_API_KEY + ':' + cloud.MQTT_API_SECRET).toString('base64');
  const post = async (path, body) => {
    const response = await fetch(management + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: authHeader, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    await response.body?.cancel();
    return response.status;
  };
  let app, server, volume, running, cleanup, probe, tap;
  const paths = [];
  try {
    const result = await createApplication('standalone');
    app = result.app;
    assert.equal(result.env.agentTransport, 'mqtt');
    await app.listen(0, '127.0.0.1');
    const at = await app.getUrl();
    server = createServer({ key: await readFile(resolve(tls, 'key.pem')), cert: ca }, app.getHttpAdapter().getInstance());
    server.listen(0, '0.0.0.0');
    await once(server, 'listening');
    const registerOwner = async username => {
      assert.equal((await call('/auth/register', { at, method: 'POST', body: identity(username) })).status, 201);
      const logged = await call('/auth/login', { at, method: 'POST', body: { identifier: username, password } });
      assert.equal(logged.status, 200);
      return logged.data.accessToken;
    };
    const access = await registerOwner('cloud-' + suffix);
    const outsider = await registerOwner('other-' + suffix);
    const request = (path, method, body) => call(path, { at, method, body, access });
    cleanup = request;
    const enroll = async () => {
      const created = await request('/servers', 'POST', { name: 'Isolated Cloud fixture' });
      assert.equal(created.status, 201);
      const path = '/servers/' + created.data.server.id;
      paths.push(path);
      const agent = await call('/agent/register', { at, method: 'POST', body: {
        registrationToken: created.data.enrollment.registrationToken, version: '0.2.1',
      } });
      assert.equal(agent.status, 201);
      const asAgent = (route, body) => call('/agent' + route, { at, method: 'POST', body, access: agent.data.credential });
      return { path, identity: agent.data, asAgent };
    };
    const a = await enroll(), b = await enroll();
    assert.equal((await call(a.path + '/tasks', { at, access: outsider })).status, 404);
    assert.equal((await call(a.path + '/refresh', { at, method: 'POST', access: outsider, body: { action: 'GET_METRICS' } })).status, 404);
    assert.equal((await call('/agent/tasks/poll', { at, method: 'POST', body: { mode: 'claim' } })).status, 401);
    const broker = app.get(MqttBroker);
    const originalProvision = broker.provision.bind(broker);
    const aProvisioned = new Promise(resolve => {
      broker.provision = async (...args) => {
        const config = await originalProvision(...args);
        if (args[0] === a.identity.agentId) resolve(config);
        return config;
      };
    });
    let checks = 0;
    const fleet = app.get(FleetService);
    const claim = fleet.mqttClaim.bind(fleet);
    fleet.mqttClaim = (...args) => { checks++; return claim(...args); };

    await docker('volume', 'create', name);
    volume = true;
    const state = ['--mount', 'type=volume,source=' + name + ',target=/state'];
    const initializer = spawn('docker', ['run', '--rm', '-i', ...state, 'golang:1.25-bookworm',
      'sh', '-ec', 'umask 077; cat > /state/identity.json'], { stdio: ['pipe', 'ignore', 'inherit'] });
    initializer.stdin.end(JSON.stringify(a.identity));
    assert.equal((await once(initializer, 'exit'))[0], 0);
    await docker('run', '--name', name, '-d', ...state,
      '--mount', 'type=bind,source=' + tls + ',target=/tls,readonly',
      '--mount', 'type=bind,source=' + resolve(__dirname, '../../agent/dist') + ',target=/artifacts,readonly',
      '-e', 'SSL_CERT_FILE=/tls/ca.pem', 'golang:1.25-bookworm', '/artifacts/vpshub-agent-linux-amd64',
      'run', '--backend', 'https://host.docker.internal:' + server.address().port, '--identity', '/state/identity.json');
    running = true;
    await eventually(async function online() {
      return (await request(a.path)).data.connectionStatus === 'ONLINE';
    });
    const aConfig = await aProvisioned;
    assert.equal(aConfig.wakeMinIntervalSeconds, 5);
    assert.equal((await b.asAgent('/mqtt-credentials', { version: '0.2.0' })).status, 404);
    const bResponse = await b.asAgent('/mqtt-credentials', { version: '0.2.1' });
    assert.equal(bResponse.status, 200);
    const bConfig = bResponse.data;
    assert.ok(aConfig.username !== bConfig.username && aConfig.password !== bConfig.password);
    const connect = config => {
      const url = new URL(config.brokerUrl);
      return connectAsync('mqtts://' + url.host, {
        protocolVersion: 5, clean: true, reconnectPeriod: 0, connectTimeout: 7000, servername: url.hostname,
        rejectUnauthorized: true, clientId: config.clientId, username: config.username, password: config.password,
      });
    };
    probe = await connect(bConfig);
    probe.on('error', () => {});
    assert.equal((await probe.subscribeAsync(bConfig.topic, { qos: 1 }))[0].qos, 1);
    const otherSubscription = await probe.subscribeAsync(aConfig.topic, { qos: 1 }).catch(error => error);
    assert.ok(otherSubscription instanceof Error || otherSubscription[0]?.qos >= 128);
    let bMessages = 0;
    probe.on('message', () => { bMessages++; });
    const list = async () => (await request(a.path + '/tasks')).data.items;
    await eventually(async function initialTaskComplete() {
      const tasks = await list();
      return tasks.length === 1 && tasks[0].status === 'SUCCESS' && checks >= 2;
    });
    const publish = event => post('/publish', { topic: aConfig.topic, qos: 1, retain: false, payload: JSON.stringify(event) });
    const wake = () => ({ eventId: randomUUID(), eventType: 'task.ready', timestamp: new Date().toISOString() });
    await wait(400);
    const beforeInvalid = checks;
    assert.equal(await publish({ ...wake(), action: 'GET_METRICS' }), 200);
    await wait(650);
    assert.equal(checks, beforeInvalid);
    assert.equal((await list()).length, 1);
    const start = checks;
    for (let i = 0; i < 8; i++) {
      assert.equal(await publish(wake()), 200);
      await wait(130);
    }
    await eventually(async function wakesCoalesced() { return checks > start; }, 8000);
    await wait(500);
    assert.equal(checks - start, 1);
    assert.equal((await list()).length, 1);
    tap = await connect({ ...aConfig, clientId: 'vpshub-test-tap-' + suffix });
    tap.on('error', () => {});
    assert.equal((await tap.subscribeAsync(aConfig.topic, { qos: 1 }))[0].qos, 1);
    const delivered = once(tap, 'message', { signal: AbortSignal.timeout(10000) });
    delivered.catch(() => {});
    const queued = await request(a.path + '/refresh', 'POST', { action: 'GET_METRICS' });
    assert.equal(queued.status, 202);
    const [topic, payload, packet] = await delivered;
    assert.equal(topic, aConfig.topic);
    assert.equal(packet.qos, 1);
    assert.equal(packet.retain, false);
    const event = JSON.parse(payload);
    assert.deepEqual(Object.keys(event).sort(), ['eventId', 'eventType', 'timestamp']);
    assert.equal(event.eventType, 'task.ready');
    await eventually(async function queuedTaskComplete() {
      return (await list()).some(task => task.action === 'GET_METRICS' && task.status === 'SUCCESS');
    });
    assert.equal(bMessages, 0);
    const rotated = await b.asAgent('/mqtt-credentials', { version: '0.2.1' });
    assert.equal(rotated.status, 200);
    assert.ok(rotated.data.password !== bConfig.password && rotated.data.username === bConfig.username);
    await assert.rejects(connect(bConfig), error => [4, 5, 134, 135].includes(error.code));
    if (probe.connected) await once(probe, 'close', { signal: AbortSignal.timeout(10000) });
    await probe.endAsync(true);
    probe = await connect(rotated.data);
    probe.on('error', () => {});
    const disconnect = once(probe, 'close', { signal: AbortSignal.timeout(10000) });
    disconnect.catch(() => {});
    assert.equal((await request(b.path + '/agent/revoke', 'POST')).status, 200);
    await disconnect;
    assert.equal((await b.asAgent('/tasks/poll', { mode: 'claim' })).status, 401);
    await assert.rejects(connect(rotated.data), error => [4, 5, 134, 135].includes(error.code));
  } finally {
    if (probe) await probe.endAsync(true).catch(() => {});
    if (tap) await tap.endAsync(true).catch(() => {});
    if (running) await docker('rm', '--force', name).catch(() => {});
    if (volume) await docker('volume', 'rm', name).catch(() => {});
    if (cleanup) for (const path of paths) await cleanup(path + '/agent/revoke', 'POST');
    if (server) await new Promise(done => server.close(done));
    if (app) await app.close();
    for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
module.exports = { checkCloudMqtt };
