import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { resolve4, resolve6 } from 'node:dns/promises';
import { request } from 'node:https';
import { readR2Configuration, R2Storage } from '../src/modules/fleet/r2-storage';

let stage = 'configuration';
const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');

async function probe() {
  const config = readR2Configuration();
  if (!config) throw new Error('Missing R2 configuration');
  const origin = process.env.FILE_TRANSFER_PROBE_ORIGIN || 'http://localhost:5175';
  const storage = new R2Storage(config);
  const prefix = 'vpshub-probe/' + randomUUID() + '/';
  const normal = prefix + randomUUID();
  const multipart = prefix + randomUUID();
  const cancelled = prefix + randomUUID();
  const browserObject = prefix + randomUUID();
  const objects: string[] = [];
  const uploads = new Map<string, string>();
  let cleanupErrors = 0;

  const put = (url: string, data: Uint8Array, headers?: HeadersInit) => fetch(url, {
    method: 'PUT', headers, body: new Uint8Array(data), redirect: 'error', signal: AbortSignal.timeout(45_000),
  });
  const downloaded = async (key: string) => {
    const response = await fetch(await storage.getURL(key), { redirect: 'error', signal: AbortSignal.timeout(45_000) });
    assert.equal(response.status, 200);
    return new Uint8Array(await response.arrayBuffer());
  };
  const reach = (family: 4 | 6) => new Promise<boolean>(resolve => {
    const req = request(config.endpoint, { family, method: 'HEAD', timeout: 4000 }, response => {
      response.resume();
      resolve(Boolean(response.statusCode));
    });
    req.once('timeout', () => req.destroy());
    req.once('error', () => resolve(false));
    req.end();
  });

  try {
    stage = 'DNS';
    const hostname = new URL(config.endpoint).hostname;
    const [v4, v6] = await Promise.all([resolve4(hostname).catch(() => []), resolve6(hostname).catch(() => [])]);
    const [ipv4, ipv6] = await Promise.all([reach(4), reach(6)]);
    console.log('R2 network', { dnsA: v4.length > 0, dnsAAAA: v6.length > 0, ipv4, ipv6 });

    stage = 'presigned single PUT/GET';
    const fixture = Buffer.alloc(1024, 0x7a);
    const putURL = await storage.putURL(normal, fixture.length);
    assert.ok(new URL(putURL).searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('content-length'));
    const cors = await fetch(putURL, { method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' } });
    const corsAllowed = cors.ok && cors.headers.get('access-control-allow-origin') === origin;
    console.log('R2 browser preflight', { status: cors.status, allowed: corsAllowed });
    await cors.body?.cancel();
    objects.push(normal);
    const conditional = { 'If-None-Match': '*' };
    const wrongSize = await put(putURL, fixture.subarray(0, 16), conditional);
    assert.ok(!wrongSize.ok);
    await wrongSize.body?.cancel();
    assert.equal((await put(putURL, fixture, conditional)).status, 200);
    const replay = await put(putURL, fixture, conditional);
    assert.equal(replay.status, 412);
    await replay.body?.cancel();
    assert.equal((await storage.head(normal)).ContentLength, fixture.length);
    assert.equal(sha(await downloaded(normal)), sha(fixture));
    const range = await fetch(await storage.getURL(normal), { headers: { Range: 'bytes=0-15' },
      redirect: 'error', signal: AbortSignal.timeout(10_000) });
    assert.equal(range.status, 206);
    assert.equal(sha(new Uint8Array(await range.arrayBuffer())), sha(fixture.subarray(0, 16)));
    console.log('R2 single PUT/HEAD/GET, size, replay, Range and SHA-256 verified', { bytes: fixture.length });

    stage = 'multipart PUT/complete/GET';
    const firstPart = Buffer.alloc(5 * 1024 * 1024, 0x6a);
    const lastPart = Buffer.alloc(1024, 0x6b);
    const { UploadId: uploadId } = await storage.begin(multipart);
    assert.ok(uploadId);
    uploads.set(multipart, uploadId);
    for (const [index, data] of [firstPart, lastPart].entries()) {
      const signed = await storage.partURL(multipart, uploadId, index + 1, data.length);
      const response = await put(signed, data);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('etag'));
    }
    const { Parts: listed } = await storage.listParts(multipart, uploadId);
    assert.deepEqual(listed?.map(part => part.Size), [firstPart.length, lastPart.length]);
    objects.push(multipart);
    await storage.complete(multipart, uploadId, listed!.map(({ PartNumber, ETag }) => ({ PartNumber: PartNumber!, ETag: ETag! })));
    uploads.delete(multipart);
    assert.equal((await storage.head(multipart)).ContentLength, firstPart.length + lastPart.length);
    assert.equal(sha(await downloaded(multipart)), sha(Buffer.concat([firstPart, lastPart])));
    console.log('R2 multipart ListParts/complete and SHA-256 verified', { bytes: firstPart.length + lastPart.length, parts: 2 });

    stage = 'abort multipart';
    const pending = await storage.begin(cancelled);
    assert.ok(pending.UploadId);
    uploads.set(cancelled, pending.UploadId);
    await storage.abort(cancelled, pending.UploadId);
    uploads.delete(cancelled);
    const remains = await storage.listParts(cancelled, pending.UploadId).then(() => true, error => {
      if (error?.$metadata?.httpStatusCode !== 404) throw error;
      return false;
    });
    assert.equal(remains, false);
    console.log('R2 multipart abort verified');

    const modulePath = process.env.FILE_TRANSFER_PROBE_BROWSER_MODULE;
    if (modulePath && corsAllowed) {
      stage = 'real browser multipart';
      const { chromium } = require(modulePath);
      const browser = await chromium.launch({ executablePath: process.env.FILE_TRANSFER_PROBE_BROWSER_EXE || undefined });
      try {
        const start = await storage.begin(browserObject);
        assert.ok(start.UploadId);
        uploads.set(browserObject, start.UploadId);
        const url = await storage.partURL(browserObject, start.UploadId, 1, fixture.length);
        const page = await browser.newPage();
        await page.route(origin + '/__vpshub_r2_probe', (route: { fulfill: (options: object) => unknown }) =>
          route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>VPSHub R2 probe</title>' }));
        await page.goto(origin + '/__vpshub_r2_probe');
        const result = await page.evaluate(async (input: { url: string; length: number }) => {
          const response = await fetch(input.url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' },
            body: new Uint8Array(input.length).fill(0x7a), redirect: 'error', signal: AbortSignal.timeout(15_000) });
          return { status: response.status, tag: response.headers.get('etag') };
        }, { url, length: fixture.length });
        assert.equal(result.status, 200);
        assert.ok(result.tag);
        objects.push(browserObject);
        await storage.complete(browserObject, start.UploadId, [{ PartNumber: 1, ETag: result.tag }]);
        uploads.delete(browserObject);
        assert.equal(sha(await downloaded(browserObject)), sha(fixture));
        console.log('R2 real browser multipart, CORS, ETag and SHA-256 verified');
      } finally {
        await browser.close();
      }
    }
  } finally {
    for (const [key, id] of uploads) {
      try { await storage.abort(key, id); } catch { cleanupErrors++; }
    }
    for (const key of objects) {
      try {
        await storage.delete(key);
        const exists = await storage.head(key).then(() => true, error => {
          if (error?.$metadata?.httpStatusCode !== 404) throw error;
          return false;
        });
        if (exists) cleanupErrors++;
      } catch { cleanupErrors++; }
    }
    storage.close();
    console.log('R2 test cleanup', { objects: objects.length, outstandingMultipart: uploads.size, errors: cleanupErrors });
    if (cleanupErrors) process.exitCode = 1;
  }
}

void probe().catch((error: { name?: string; $metadata?: { httpStatusCode?: number } }) => {
  console.error('R2 probe failed', { stage, error: error.name, status: error.$metadata?.httpStatusCode });
  process.exitCode = 1;
});
