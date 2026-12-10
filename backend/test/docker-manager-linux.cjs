const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { createServer } = require('node:https');
const { resolve } = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const wait = ms => new Promise(done => setTimeout(done, ms));

async function exerciseLinuxDockerManager({ app, at, call, access }) {
  const root = resolve(__dirname, '../..');
  const work = await mkdtemp(resolve(root, 'backend/.test-db/docker-tls-'));
  const bind = (source, target) => ['--mount', `type=bind,source=${source},target=${target},readonly`];
  const stamp = randomUUID().slice(0, 8);
  const image = 'golang:1.25-bookworm';
  const identities = [];
  let listener;
  try {
    await exec('docker', ['run', '--rm', '-v', work + ':/tls', image, 'openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', '/tls/key.pem', '-out', '/tls/ca.pem', '-days', '1', '-subj', '/CN=host.docker.internal',
      '-addext', 'subjectAltName=DNS:host.docker.internal']);
    listener = createServer({ key: await readFile(resolve(work, 'key.pem')), cert: await readFile(resolve(work, 'ca.pem')) },
      app.getHttpAdapter().getInstance());
    listener.listen(0, '0.0.0.0');
    await once(listener, 'listening');
    const backend = 'https://host.docker.internal:' + listener.address().port;
    const enrolled = await call('/servers', { at, access, method: 'POST', body: { name: 'Docker Linux fixture' } });
    assert.equal(enrolled.status, 201);
    const path = '/servers/' + enrolled.data.server.id + '/docker/tasks';
    const volume = 'vpshub-phase41-identity-' + stamp;
    const container = 'vpshub-phase41-agent-' + stamp;
    identities.push({ container, volume });
    const common = [...bind(resolve(root, 'agent/dist/v0.7.0'), '/binary'), ...bind(work, '/tls'),
      '--mount', `type=volume,source=${volume},target=/state`, '-e', 'SSL_CERT_FILE=/tls/ca.pem'];
    const binary = '/binary/vpshub-agent-linux-amd64';
    const options = ['--backend', backend, '--identity', '/state/identity.json'];
    const register = spawn('docker', ['run', '--rm', '-i', ...common, image, binary, 'register', ...options], { stdio: ['pipe', 'ignore', 'inherit'] });
    register.stdin.end(enrolled.data.enrollment.registrationToken + '\n');
    assert.equal((await once(register, 'exit'))[0], 0);
    await exec('docker', ['run', '--rm', '-d', '--name', container, ...common, '--mount',
      'type=volume,source=vpshub-phase41-sock,target=/isolated,readonly', image, 'sh', '-ec',
      'ln -s /isolated/docker.sock /run/docker.sock; exec "$@"', 'fixture', binary, 'run', ...options]);
    const task = async input => {
      const queued = await call(path, { at, access, method: 'POST', body: { requestId: randomUUID(), input } });
      assert.equal(queued.status, 202, JSON.stringify(queued.error));
      for (let attempt = 0; attempt < 40; attempt++) {
        const read = await call(path + '/' + queued.data.id, { at, access });
        assert.equal(read.status, 200);
        if (read.data.status === 'SUCCESS') return read.data.result;
        assert.ok(['RUNNING','PENDING'].includes(read.data.status), JSON.stringify(read.data.error_message));
        await wait(300);
      }
      assert.fail('Agent did not finish the leased task');
    };
    assert.equal((await task({ operation: 'overview' })).status, 'running');
    const name = 'vpshub-phase41-api-' + stamp;
    const created = await task({ operation: 'create', kind: 'volumes', name });
    assert.equal(created.Name, name);
    const volumeInfo = await task({ operation: 'inspect', kind: 'volumes', id: name });
    assert.equal(volumeInfo.Name, name);
    assert.deepEqual(await task({ operation: 'remove', kind: 'volumes', id: name, confirm: true }), { ok: true });
  } finally {
    for (const { container, volume } of identities) {
      await exec('docker', ['stop', '-t', '2', container]).catch(() => {});
      await exec('docker', ['volume', 'rm', volume]).catch(() => {});
    }
    if (listener) await new Promise(done => listener.close(done));
    await rm(work, { recursive: true, force: true });
  }
}

module.exports = { exerciseLinuxDockerManager };
