const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { mkdir, mkdtemp, readFile, rm, rmdir } = require('node:fs/promises');
const { createServer } = require('node:https');
const { resolve } = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const wait = ms => new Promise(done => setTimeout(done, ms));
const image = 'golang:1.25-bookworm';

async function exerciseLinuxFileManager({ app, at, call, access, password }) {
  const advanced = process.env.VPSHUB_FILE_ADVANCED === '1';
  const transfer = process.env.VPSHUB_FILE_R2_E2E === '1';
  const root = resolve(__dirname, '../..');
  const scratch = resolve(root, 'backend/.test-db');
  await mkdir(scratch, { recursive: true });
  const certs = await mkdtemp(resolve(scratch, 'file-tls-'));
  const volume = 'vpshub-phase31-' + randomBytes(5).toString('hex');
  const certMount = ['--mount', 'type=bind,source=' + certs + ',target=/tls,readonly'];
  const disk = ['--mount', 'type=volume,source=' + volume + ',target=/sandbox'];
  const containers = [];
  let server, browser, vite;
  const agentResponses = [];
  const requestsByAgent = new Map();
  try {
    await exec('docker', ['run', '--rm', '--mount', 'type=bind,source=' + certs + ',target=/tls', image,
      'openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', '/tls/key.pem', '-out', '/tls/ca.pem',
      '-days', '1', '-subj', '/CN=host.docker.internal', '-addext', 'subjectAltName=DNS:host.docker.internal']);
    const handler = app.getHttpAdapter().getInstance();
    server = createServer({ key: await readFile(resolve(certs, 'key.pem')), cert: await readFile(resolve(certs, 'ca.pem')) },
      (request, response) => {
        const route = request.url?.replace(/\b[a-f0-9-]{36}\b/g, ':id');
        response.on('finish', () => {
          agentResponses.push([route, response.statusCode]);
          const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
          if (token && route?.startsWith('/api/agent/')) {
            const hash = createHash('sha256').update(token).digest('hex');
            requestsByAgent.set(hash, (requestsByAgent.get(hash) ?? 0) + 1);
          }
        });
        handler(request, response);
      });
    server.listen(0, '0.0.0.0');
    await once(server, 'listening');
    const backend = 'https://host.docker.internal:' + server.address().port;
    await exec('docker', ['volume', 'create', volume]);
    const policy = JSON.stringify({ roots: [{ id: 'workspace', mode: 'READ_WRITE', path: '/sandbox/work' }] });
    const prepare = 'mkdir -p /sandbox/work/sub /sandbox/state-old /sandbox/state-new && printf "%s" "$1" > /sandbox/policy.json'
      + ' && chmod 0644 /sandbox/policy.json && printf "const fixture = true;\n" > /sandbox/work/sub/example.ts'
      + ' && touch /sandbox/work/.hidden /sandbox/work/alpha.txt && printf "\\0" > /sandbox/work/binary'
      + ' && chmod 0600 /sandbox/work/binary && chmod 0750 /sandbox/work && chown 65532:65532 /sandbox/work /sandbox/work/sub /sandbox/work/sub/example.ts /sandbox/state-old /sandbox/state-new';
    await exec('docker', ['run', '--rm', ...disk, image, 'sh', '-c', prepare, 'fixture', policy]);
    const start = async (label, artifact) => {
      const enrolled = await call('/servers', { at, method: 'POST', access, body: { name: 'Linux file fixture ' + label } });
      assert.equal(enrolled.status, 201);
      const serverId = enrolled.data.server.id;
      const binary = ['--mount', 'type=bind,source=' + resolve(root, artifact) + ',target=/binary,readonly'];
      const args = [...disk, ...certMount, ...binary, '--user', '65532:65532', '--cap-drop=ALL',
        '-e', 'SSL_CERT_FILE=/tls/ca.pem', '-e', 'VPSHUB_FILE_ROOTS_FILE=/sandbox/policy.json', image, '/binary/vpshub-agent-linux-amd64'];
      const options = ['--backend', backend, '--identity', '/sandbox/state-' + label + '/identity.json'];
      const register = spawn('docker', ['run', '--rm', '-i', ...args, 'register', ...options], { stdio: ['pipe', 'ignore', 'inherit'] });
      register.stdin.end(enrolled.data.enrollment.registrationToken + '\n');
      assert.equal((await once(register, 'exit'))[0], 0);
      const { stdout } = await exec('docker', ['run', '--rm', '-d', ...args, 'run', ...options]);
      const id = stdout.trim();
      assert.match(id, /^[a-f0-9]{64}$/);
      containers.push(id);
      return { id, serverId };
    };
    const old = transfer ? null : await start('old', advanced ? 'agent/dist/phase31-fs042' : 'agent/dist');
    const current = await start('new', transfer ? 'agent/dist/v0.6.0' : advanced ? 'agent/dist/v0.5.0' : 'agent/dist/phase31-test');
    const route = '/servers/' + current.serverId;
    const snapshot = ({ serverId }) => call('/servers/' + serverId + '/snapshots', { at, access });
    for (const agent of [old, current].filter(Boolean)) {
      let ready = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        if ((await snapshot(agent)).data.SYSTEM_INFO?.status === 'SUCCESS') { ready = true; break; }
        await wait(500);
      }
      assert.ok(ready, 'Agent did not finish initial monitoring');
    }
    if (transfer) {
      const fixture = require('./file-transfer-r2.cjs');
      const options = { call, at, access, password, serverId: current.serverId };
      if (process.env.VPSHUB_R2_BROWSER_ONLY === '1') await fixture.exerciseR2Browser(options);
      else await fixture.exerciseR2Transfer(options);
      return;
    }
    const stats = async ({ id }) => {
      const { stdout } = await exec('docker', ['exec', id, 'sh', '-c', 'grep -E "VmRSS|VmHWM" /proc/1/status; head -n 1 /sys/fs/cgroup/cpu.stat; cat /sys/class/net/eth0/statistics/rx_bytes /sys/class/net/eth0/statistics/tx_bytes']);
      const [rssKiB, peakKiB, cpuUsec, rx, tx] = stdout.trim().split(/\r?\n/).map(line => Number(line.match(/\d+/)[0]));
      return { rssKiB, peakKiB, cpuUsec, rx, tx };
    };
    const sampleSeconds = Number(process.env.VPSHUB_FILE_IDLE_SECONDS ?? 0);
    if (sampleSeconds > 0) {
      const { Database } = require('../dist/src/database/database.module.js');
      const hashes = await Promise.all([old, current].map(async agent =>
        (await app.get(Database).agents.findFirstOrThrow({ where: { server_id: agent.serverId }, select: { token_hash: true } })).token_hash));
      const counts = () => hashes.map(hash => requestsByAgent.get(hash) ?? 0);
      const before = await Promise.all([stats(old), stats(current)]);
      const httpBefore = counts();
      await wait(sampleSeconds * 1000);
      const httpAfter = counts();
      const after = await Promise.all([stats(old), stats(current)]);
      console.log('Agent idle', JSON.stringify(after.map((data, index) =>
        ({ agent: index === 0 ? 'before' : 'after', seconds: sampleSeconds,
          httpRequests: httpAfter[index] - httpBefore[index], rssKiB: data.rssKiB, cpuUsec: data.cpuUsec - before[index].cpuUsec,
          rxBytes: data.rx - before[index].rx, txBytes: data.tx - before[index].tx }))));
    }
    if (process.env.VPSHUB_PLAYWRIGHT_MODULE) {
      const { chromium } = require(process.env.VPSHUB_PLAYWRIGHT_MODULE);
      const frontend = resolve(root, 'frontend');
      vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5191', '--strictPort', '--host', '127.0.0.1'], {
        cwd: frontend, env: { ...process.env, VITE_API_URL: at + '/api' }, stdio: 'ignore',
      });
      const url = 'http://127.0.0.1:5191';
      let ready = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        try { if ((await fetch(url)).ok) { ready = true; break; } } catch {}
        await wait(250);
      }
      assert.ok(ready, 'Vite fixture did not start');
      browser = await chromium.launch({ executablePath: process.env.VPSHUB_BROWSER_EXE || undefined });
      const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
      page.setDefaultTimeout(20_000);
      const pageErrors = [];
      const fileResponses = [];
      let requests = 0;
      page.on('pageerror', error => pageErrors.push(error.message));
      page.on('request', request => { if (request.url().includes('/files/tasks')) requests++; });
      page.on('response', response => {
        if (response.url().includes('/files/tasks')) fileResponses.push(response.status());
      });
      await page.goto(url + route);
      await page.locator('input[name="identifier"], input[autocomplete="username"]').fill('file-owner');
      await page.locator('input[type="password"]').fill(password);
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/api/auth/login') && response.ok()),
        page.getByRole('button', { name: 'Đăng nhập', exact: true }).click(),
      ]);
      await page.goto(url + route);
      const tab = page.getByRole('tab', { name: 'Tệp & Thư mục' });
      await tab.waitFor();
      assert.equal(requests, 0);
      await tab.click();
      await page.getByRole('button', { name: 'sub', exact: true }).waitFor().catch(async error => {
        const text = await page.getByRole('tabpanel').innerText();
        throw new Error(`${text.slice(0, 350)} (responses: ${fileResponses.join(', ')}, errors: ${pageErrors.join(', ')})`, { cause: error });
      });
      await page.getByRole('checkbox', { name: 'Tệp ẩn' }).check();
      await page.getByText('.hidden', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Tên', exact: true }).click();
      await page.locator('th[aria-sort="descending"]').waitFor();
      const search = page.getByRole('textbox', { name: 'Tìm theo tên' });
      await search.fill('alpha');
      await search.press('Enter');
      await page.getByRole('cell', { name: 'alpha.txt', exact: true }).waitFor();
      await page.getByRole('button', { name: 'sub', exact: true }).waitFor({ state: 'hidden' });
      await search.fill('');
      await search.press('Enter');
      await page.getByRole('button', { name: 'sub', exact: true }).click();
      await page.getByRole('button', { name: 'Xem example.ts' }).click();
      const viewer = page.locator('section[aria-label="File Manager"] [role="tabpanel"]');
      await viewer.getByText('TypeScript', { exact: false }).waitFor();
      await viewer.getByRole('textbox', { name: 'Tìm trong nội dung' }).fill('fixture');
      await viewer.getByRole('button', { name: 'Kết quả tiếp' }).click();
      const text = viewer.getByRole('textbox', { name: 'Nội dung tệp' });
      assert.equal(await text.evaluate(element => element.value.slice(element.selectionStart, element.selectionEnd)), 'fixture');
      await viewer.getByRole('button', { name: 'Về danh sách thư mục' }).click();
      const dialog = page.getByRole('dialog');
      await page.getByRole('navigation', { name: 'Đường dẫn thư mục' }).getByRole('button', { name: 'workspace', exact: true }).click();
      await page.getByRole('button', { name: 'Thư mục mới', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Tên', exact: true }).fill('created-by-browser');
      await dialog.getByRole('button', { name: 'Tạo thư mục', exact: true }).click();
      await page.getByRole('button', { name: 'created-by-browser', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Tệp mới', exact: true }).click();
      await dialog.getByRole('textbox', { name: 'Tên', exact: true }).fill('browser.txt');
      await dialog.getByRole('textbox', { name: /Nội dung ban đầu/ }).fill('browser verification');
      await dialog.getByRole('button', { name: 'Tạo tệp', exact: true }).click();
      await page.getByRole('status').filter({ hasText: 'Đã tạo browser.txt.' }).waitFor();
      await page.getByRole('button', { name: 'Xem browser.txt' }).waitFor();
      const pathInput = page.getByRole('textbox', { name: 'Đường dẫn', exact: true });
      await pathInput.fill('/workspace/../outside');
      await pathInput.press('Enter');
      await page.getByRole('alert').filter({ hasText: 'Dùng đường dẫn tương đối' }).waitFor();
      for (const [width, height] of [[768, 1024], [390, 844]]) {
        await page.setViewportSize({ width, height });
        const dark = width === 390;
        const darkNow = await page.evaluate(() => document.documentElement.classList.contains('dark'));
        if (dark !== darkNow) await page.getByRole('button', { name: dark ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng' }).click();
        await page.waitForFunction(dark => document.documentElement.classList.contains('dark') === dark, dark);
        assert.ok(await tab.isVisible());
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
      assert.deepEqual(pageErrors, []);
    } else {
      const task = async (action, input) => {
        const created = await call(route + '/files/tasks', { at, method: 'POST', access,
          body: { action, input, requestId: require('node:crypto').randomUUID() } });
        assert.equal(created.status, 202);
        let status;
        for (let attempt = 0; attempt < 35; attempt++) {
          const response = await call(route + '/files/tasks/' + created.data.id, { at, access });
          status = response.data.status;
          if (!['PENDING', 'RUNNING'].includes(response.data.status)) return response.data;
          await wait(500);
        }
        throw new Error(`Linux Agent task ${action} did not finish (${status})`);
      };
      assert.deepEqual((await task('FILE_ROOTS', {})).result.roots, [{ id: 'workspace', mode: 'READ_WRITE' }]);
      const root = { root: 'workspace', path: '' };
      assert.equal((await task('FILE_LIST', root)).result.directory.writable, true);
      assert.equal((await task('FILE_READ', { ...root, path: 'sub/example.ts' })).result.content, 'const fixture = true;\n');
      assert.equal((await task('FILE_READ', { ...root, path: 'binary' })).error_message, 'FILE_FORBIDDEN');
      assert.equal((await task('DIRECTORY_CREATE', { ...root, name: 'fresh' })).status, 'SUCCESS');
      assert.equal((await task('FILE_CREATE', { ...root, path: 'fresh', name: 'note', content: 'unprivileged' })).status, 'SUCCESS');
      if (advanced) {
        const open = await task('FILE_EDIT', { ...root, path: 'sub/example.ts' });
        assert.equal(open.result.entry.writable, true);
        const edited = { ...root, path: 'sub/example.ts', revision: open.result.revision, content: 'x'.repeat(64 * 1024) };
        assert.equal((await task('FILE_SAVE', edited)).status, 'SUCCESS');
        assert.equal((await task('FILE_SAVE', edited)).error_message, 'FILE_CHANGED');
        assert.equal((await task('FILE_DUPLICATE', { ...root, path: 'sub', destination: 'copy' })).status, 'SUCCESS');
        assert.equal((await task('FILE_MOVE', { ...root, path: 'copy/example.ts', destination: 'fresh/edited.ts' })).status, 'SUCCESS');
        assert.equal((await task('FILE_RENAME', { ...root, path: 'fresh/edited.ts', destination: 'fresh/renamed.ts' })).status, 'SUCCESS');
        assert.equal((await task('FILE_DELETE', { root: root.root, paths: ['fresh', 'copy'] })).result.count, 2);
      }
    }
  } catch (error) {
    console.error('Isolated Agent HTTP status', JSON.stringify(agentResponses));
    for (const id of containers) {
      const result = await exec('docker', ['logs', '--tail', '12', id]).catch(() => null);
      if (result) console.error(result.stderr);
    }
    throw error;
  } finally {
    if (browser) await browser.close();
    if (vite && vite.exitCode === null && vite.signalCode === null) { vite.kill(); await once(vite, 'exit'); }
    if (containers.length) await exec('docker', ['stop', '--time', '3', ...containers]);
    await exec('docker', ['volume', 'rm', volume]).catch(() => {});
    if (server) await new Promise(done => server.close(done));
    for (const name of ['key.pem', 'ca.pem']) await rm(resolve(certs, name), { force: true });
    await rmdir(certs);
  }
}

module.exports = { exerciseLinuxFileManager };
