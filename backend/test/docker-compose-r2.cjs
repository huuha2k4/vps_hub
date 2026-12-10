const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { createServer } = require('node:https');
const { resolve } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');

const exec = promisify(execFile);
const daemon = 'vpshub-phase41-compose-engine';

async function exerciseComposeR2({ app, at, call, access }) {
  const repo = resolve(__dirname, '../..');
  const scratch = await mkdtemp(resolve(repo, 'backend/.test-db/compose-r2-'));
  const stamp = randomUUID().slice(0, 8);
  const projectName = 'vpshub-r2-' + stamp;
  const path = 'opt/' + projectName;
  const binary = '/root/compose-r2-agent-' + stamp;
  const certFile = '/root/compose-r2-ca-' + stamp;
  const agentState = '/var/lib/vpshub-agent/identity.json';
  const engine = (...args) => exec('docker', ['exec', daemon, 'docker', ...args]);
  let listener, startedProject;
  try {
    await exec('docker', ['run', '--rm', '-v', scratch + ':/tls', 'golang:1.25-bookworm', 'openssl', 'req', '-x509', '-newkey',
      'rsa:2048', '-nodes', '-keyout', '/tls/key.pem', '-out', '/tls/ca.pem', '-days', '1', '-subj', '/CN=host.docker.internal',
      '-addext', 'subjectAltName=DNS:host.docker.internal']);
    listener = createServer({ key: await readFile(resolve(scratch, 'key.pem')), cert: await readFile(resolve(scratch, 'ca.pem')) },
      app.getHttpAdapter().getInstance());
    listener.listen(0, '0.0.0.0');
    await once(listener, 'listening');
    const backend = 'https://host.docker.internal:' + listener.address().port;
    const request = (route, method = 'GET', body) => call(route, { at, access, method, body });
    const enrolled = await request('/servers', 'POST', { name: projectName });
    assert.equal(enrolled.status, 201);
    const prefix = '/servers/' + enrolled.data.server.id;
    const fileURL = prefix + '/files';
    const dockerURL = prefix + '/docker/tasks';
    const candidate = resolve(repo, process.env.VPSHUB_AGENT_BINARY_DIR ?? 'agent/dist/v0.7.0', 'vpshub-agent-linux-amd64');
    await exec('docker', ['cp', candidate, daemon + ':' + binary]);
    await exec('docker', ['cp', resolve(scratch, 'ca.pem'), daemon + ':' + certFile]);
    await exec('docker', ['exec', daemon, 'chmod', '0755', binary]);
    await exec('docker', ['exec', daemon, 'mkdir', '-m', '0700', '/var/lib/vpshub-agent']);
    const options = ['--backend', backend, '--identity', agentState];
    const environment = ['-e', 'SSL_CERT_FILE=' + certFile];
    const register = spawn('docker', ['exec', '-i', ...environment, daemon, binary, 'register', ...options], { stdio: ['pipe', 'ignore', 'inherit'] });
    register.stdin.end(enrolled.data.enrollment.registrationToken + '\n');
    assert.equal((await once(register, 'exit'))[0], 0);
    await exec('docker', ['exec','-d', ...environment, daemon, binary, 'run', ...options, '--administrator']);
    const terminal = async (url, accepted) => {
      assert.equal(accepted.status, 202, JSON.stringify(accepted.error));
      for (let attempt=0; attempt<200; attempt++) {
        const response = await request(url + '/' + accepted.data.id);
        assert.equal(response.status, 200, response.error?.code);
        if (!['PENDING','RUNNING'].includes(response.data.status)) {
          assert.equal(response.data.status, 'SUCCESS', response.data.error_message);
          return response.data;
        }
        await wait(500);
      }
      assert.fail('Task timed out in Compose/R2 fixture');
    };
    const root = 'filesystem';
    const file = async (action, input) => (await terminal(fileURL + '/tasks',
      await request(fileURL + '/tasks', 'POST', { action, input: { root, ...input }, requestId: randomUUID() }))).result;
    for (let attempt=0;attempt<30;attempt++){
      const info = await request(prefix + '/agent');
      if (info.data?.permissions?.mode === 'ADMINISTRATOR') break;
      if (attempt===29) assert.fail('Administrator Agent did not become ready');
      await wait(300);
    }
    await file('DIRECTORY_CREATE', { path:'opt', name:projectName });
    for (const name of ['frontend','backend']) await file('DIRECTORY_CREATE', { path, name });
    const upload = async (relative, content) => {
      const buffer = Buffer.from(content);
      const checksum = createHash('sha256').update(buffer).digest('hex');
      const session = await request(fileURL + '/uploads', 'POST', { root, path:path + '/' + relative, size:buffer.length, checksum, conflict:'skip' });
      assert.equal(session.status, 201, session.error?.code);
      const part = await request(fileURL + '/uploads/' + session.data.id + '/parts/1');
      assert.equal(part.status, 200);
      const put = await fetch(part.data.url, { method:'PUT', body:buffer, redirect:'error', signal:AbortSignal.timeout(20_000) });
      assert.equal(put.status, 200);
      await put.body?.cancel();
      await terminal(fileURL + '/tasks', await request(fileURL + '/uploads/' + session.data.id + '/complete', 'POST', {}));
    };
    const save = async (relative, content) => {
      const target = path + '/' + relative;
      const edit = await file('FILE_EDIT', { path:target });
      await file('FILE_SAVE', { path:target, revision:edit.revision, content });
    };
    const stack = [
      'services:',
      '  frontend:', '    build: ./frontend', '    stop_grace_period: 1s',
      '  backend:', '    build: ./backend', '    stop_grace_period: 1s', '    environment:', '      MARKER: ${MARKER}',
      '  pg:', '    image: postgres:17-alpine', '    environment:', '      POSTGRES_PASSWORD: ${PASSWORD}', '    volumes: ["pgdata:/var/lib/postgresql/data"]',
      '  redis:', '    image: redis:7-alpine', 'volumes:', '  pgdata: {}', '',
    ].join('\n');
    await upload('compose.yaml', stack);
    await upload('.env', 'MARKER=before\nPASSWORD=isolated-test-only\n');
    for (const service of ['frontend','backend']) {
      await upload(service + '/Dockerfile', 'FROM busybox:1.37\nCOPY index.html /www/index.html\nCMD ["httpd", "-f", "-h", "/www"]\n');
      await upload(service + '/index.html', service + '-before\n');
    }
    await save('.env', 'MARKER=updated\nPASSWORD=isolated-test-only\n');
    await save('compose.yaml', stack.replace('    build: ./frontend', '    build: ./frontend\n    ports: ["18081:80"]'));
    const compose = async (name, service) => {
      const operation = 'compose-' + name;
      const config = { root, files:[path + '/compose.yaml'], env:path + '/.env', ...(service ? { service } : {}) };
      const task = await terminal(dockerURL, await request(dockerURL, 'POST', {
        requestId:randomUUID(), input:{ operation, kind:'compose', config, ...(['validate','status'].includes(name) ? {} : { confirm:true }) },
      }));
      if (['pull','build','up','redeploy'].includes(name)) assert.ok(task.progress?.length, 'missing progress for ' + name);
      startedProject = task.result.project;
      return task.result;
    };
    assert.equal((await compose('validate')).projectState,'not-deployed');
    await compose('pull');
    await compose('build');
    const current = await compose('up');
    assert.equal(current.projectState,'running');
    assert.ok(current.items.find(item => item.name === 'frontend').Ports.some(port => port.PublicPort === 18081));
    const backendContainer = current.items.find(item => item.name === 'backend').id;
    assert.equal((await engine('exec',backendContainer,'printenv','MARKER')).stdout.trim(),'updated');
    await save('backend/index.html','backend-after\n');
    let result=await compose('redeploy','backend');
    assert.equal((await engine('exec',result.items.find(item => item.name === 'backend').id,'cat','/www/index.html')).stdout.trim(),'backend-after');
    await compose('stop','frontend');
    await compose('start','frontend');
    await compose('restart','frontend');
    assert.equal((await compose('down')).projectState,'not-deployed');
    result=await compose('up');
    assert.equal(result.projectState,'running');
    assert.equal((await engine('volume','inspect',startedProject + '_pgdata','--format','{{.Name}}')).stdout.trim(),startedProject + '_pgdata');
    await compose('down');
  } finally {
    if (listener) await new Promise(done => listener.close(done));
    await rm(scratch, { recursive:true, force:true });
  }
}

module.exports = { exerciseComposeR2 };
