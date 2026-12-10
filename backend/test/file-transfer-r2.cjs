const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { readR2Configuration, R2Storage } = require('../dist/src/modules/fleet/r2-storage.js');

async function exerciseR2Transfer({ call, at, access, serverId }) {
  const config = readR2Configuration();
  assert.ok(config, 'R2 test configuration is missing.');
  const storage = new R2Storage(config);
  const root = 'workspace';
  const endpoint = '/servers/' + serverId + '/files';
  const to = (path, method = 'GET', body, base = endpoint) => call(base + path, { at, access, method, body });
  const key = id => 'vpshub-transfers/' + serverId + '/' + id;
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const exports = [];
  const unfinished = new Set();
  const second = await call('/servers', { at, access, method: 'POST', body: { name: 'Isolated R2 scope fixture' } });
  assert.equal(second.status, 201);
  const otherEndpoint = '/servers/' + second.data.server.id + '/files';
  const terminal = async id => {
    for (let cycle = 0; cycle < 100; cycle++) {
      const response = await to('/tasks/' + id);
      assert.equal(response.status, 200, response.error?.code);
      if (!['PENDING', 'RUNNING'].includes(response.data.status)) return response.data;
      await wait(500);
    }
    throw new Error('R2 task did not finish');
  };
  const begin = async (path, data, conflict = 'skip', checksum = sha(data)) => {
    const response = await to('/uploads', 'POST', { root, path, size: data.length, checksum, conflict });
    assert.equal(response.status, 201, response.error?.code);
    unfinished.add(response.data.id);
    return response.data;
  };
  const upload = async (path, data, conflict, checksum) => {
    const session = await begin(path, data, conflict, checksum);
    if (data.length > 0) {
      const foreign = await to('/uploads/' + session.id + '/parts/1', 'GET', undefined, otherEndpoint);
      assert.equal(foreign.status, 404);
    }
    for (let offset = 0, part = 1; offset < data.length; offset += session.partSize, part++) {
      const signed = await to('/uploads/' + session.id + '/parts/' + part);
      assert.equal(signed.status, 200, signed.error?.code);
      const response = await fetch(signed.data.url, { method: 'PUT', body: data.subarray(offset, offset + session.partSize),
        redirect: 'error', signal: AbortSignal.timeout(45_000) });
      assert.equal(response.status, 200);
      await response.body?.cancel();
    }
    const committed = await to('/uploads/' + session.id + '/complete', 'POST', {});
    assert.equal(committed.status, 202, committed.error?.code);
    unfinished.delete(session.id);
    const repeated = await to('/uploads/' + session.id + '/complete', 'POST', {});
    assert.equal(repeated.status, 202, repeated.error?.code);
    assert.equal(repeated.data.id, committed.data.id);
    return await terminal(committed.data.id);
  };
  const download = async (input) => {
    const requestId = randomUUID();
    exports.push(key(requestId));
    const response = await to('/downloads', 'POST', { requestId, input: { root, ...input } });
    assert.equal(response.status, 202, response.error?.code);
    const task = await terminal(response.data.id);
    assert.equal(task.status, 'SUCCESS', task.error_message);
    const file = await fetch(task.result.url, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    assert.equal(file.status, 200);
    assert.ok(file.headers.get('content-disposition')?.includes('attachment'));
    const bytes = Buffer.from(await file.arrayBuffer());
    assert.equal(bytes.length, task.result.size);
    assert.equal(sha(bytes), task.result.checksum);
    return bytes;
  };

  try {
    assert.equal((await to('/tasks', 'POST', { action: 'FILE_IMPORT_R2', requestId: randomUUID(), input: {} })).status, 400);
    const sample = Buffer.alloc(17 * 1024 * 1024, 0x61);
    const started = performance.now();
    const saved = await upload('sub/transfer.bin', sample);
    assert.equal(saved.status, 'SUCCESS', saved.error_message);
    const uploaded = performance.now();
    assert.equal(sha(await download({ path: 'sub/transfer.bin' })), sha(sample));
    console.log('R2 product 17 MiB wall time', { uploadMs: Math.round(uploaded - started), downloadMs: Math.round(performance.now() - uploaded) });

    const empty = await upload('empty-fixture', Buffer.alloc(0));
    assert.equal(empty.status, 'SUCCESS', empty.error_message);
    assert.equal((await download({ path: 'empty-fixture' })).length, 0);

    const tiny = Buffer.from('fixture upload content');
    const skipped = await upload('empty-fixture', tiny, 'skip');
    assert.equal(skipped.result?.skipped, true, skipped.error_message);
    assert.equal((await upload('empty-fixture', tiny, 'keep')).status, 'SUCCESS');
    assert.deepEqual(await download({ path: 'empty-fixture (2)' }), tiny);
    const replaced = await upload('empty-fixture', tiny, 'overwrite');
    assert.equal(replaced.status, 'SUCCESS', replaced.error_message);
    assert.deepEqual(await download({ path: 'empty-fixture' }), tiny);

    const bad = await upload('invalid-checksum', tiny, 'skip', '0'.repeat(64));
    assert.equal(bad.error_message, 'FILE_CHECKSUM_MISMATCH');
    const conflict = await upload('.env', tiny);
    assert.equal(conflict.error_message, 'FILE_FORBIDDEN');
    const zip = await download({ paths: ['sub', 'empty-fixture'] });
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    const cancelled = await begin('cancelled-fixture', tiny);
    assert.equal((await to('/uploads/' + cancelled.id, 'DELETE')).status, 200);
    unfinished.delete(cancelled.id);
    assert.equal((await to('/uploads/' + cancelled.id + '/parts/1')).status, 404);
    console.log('R2 product E2E passed: multipart 17 MiB, empty file, all conflict modes, checksum, Standard policy, ZIP, cancellation and scope.');
  } finally {
    try {
      for (const id of unfinished) await to('/uploads/' + id, 'DELETE');
      for (const object of exports) await storage.delete(object);
    } finally { storage.close(); }
  }
}
async function exerciseR2Browser({ at, access, password, serverId }) {
  const { chromium } = require(process.env.VPSHUB_PLAYWRIGHT_MODULE);
  const { resolve, extname, sep } = require('node:path');
  const { readFile, stat } = require('node:fs/promises');
  const origin = 'http://localhost:5175';
  const dist = resolve(__dirname, '../../frontend/dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
  const browser = await chromium.launch({ executablePath: process.env.VPSHUB_BROWSER_EXE || undefined });
  const storage = new R2Storage(readR2Configuration());
  const downloads = new Set();
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(35_000);
    await page.route(origin + '/**', async route => {
      const requestPath = new URL(route.request().url()).pathname;
      let file = resolve(dist, '.' + requestPath);
      if (!file.startsWith(dist + sep) || !(await stat(file).catch(() => null))?.isFile()) file = resolve(dist, 'index.html');
      await route.fulfill({ contentType: types[extname(file)] || 'application/octet-stream', body: await readFile(file) });
    });
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url());
      if (request.method() === 'POST' && path.pathname.endsWith('/files/downloads')) {
        const id = request.postDataJSON().requestId;
        downloads.add('vpshub-transfers/' + serverId + '/' + id);
      }
      const response = await route.fetch({ url: at + path.pathname + path.search });
      await route.fulfill({ response });
    });
    await page.route(/^https:\/\/fonts\./, route => route.fulfill({ status: 200, body: '' }));
    await page.goto(origin + '/files/' + serverId, { waitUntil: 'domcontentloaded' });
    await page.waitForURL('**/login');
    await page.locator('input[autocomplete=username]').fill('file-owner');
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    const manager = page.getByRole('region', { name: 'File Manager' });
    const sample = Buffer.from('browser product transfer fixture');
    await manager.getByRole('button', { name: 'Tải tệp lên', exact: true }).waitFor();
    await manager.locator('input[type=file]').first().setInputFiles({ name: 'browser-fixture.txt', mimeType: 'text/plain', buffer: sample });
    await page.getByRole('dialog').getByRole('button', { name: 'Bắt đầu tải lên' }).click();
    await manager.getByRole('checkbox', { name: 'Chọn browser-fixture.txt', exact: true }).check();
    await manager.getByRole('button', { name: 'Tải xuống', exact: true }).click();
    const saved = page.waitForEvent('download');
    await manager.getByRole('link', { name: 'Tải xuống', exact: true }).click();
    const download = await saved;
    const location = await download.path();
    assert.equal(download.suggestedFilename(), 'browser-fixture.txt');
    assert.ok(location);
    assert.deepEqual(await readFile(location), sample);
    for (const width of [820, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await manager.getByRole('button', { name: 'Tải thư mục lên', exact: true }).isVisible());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    console.log('Chromium File Manager → Nest → Go Agent → R2 verified in both directions; native download matched.');
  } finally {
    await browser.close();
    try { for (const object of downloads) await storage.delete(object); }
    finally { storage.close(); }
  }
}
module.exports = { exerciseR2Transfer, exerciseR2Browser };
