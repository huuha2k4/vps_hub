const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { R2Storage } = require('../dist/src/modules/fleet/r2-storage.js');

test('server deletion only cleans R2 staging within the selected server prefix', async () => {
  const serverId = randomUUID();
  const prefix = `vpshub-transfers/${serverId}/`;
  const object = prefix + randomUUID();
  const nextObject = prefix + randomUUID();
  const upload = prefix + randomUUID();
  const outside = `vpshub-transfers/${randomUUID()}/${randomUUID()}`;
  const calls = [];
  const bucket = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ method: request.method, url, body: Buffer.concat(chunks).toString() });
    response.setHeader('Content-Type', 'application/xml');
    if (url.searchParams.has('uploads')) {
      if (url.searchParams.get('max-uploads') === '1') return response.end('<ListMultipartUploadsResult/>');
      response.end(`<ListMultipartUploadsResult><IsTruncated>false</IsTruncated>
        <Upload><Key>${upload}</Key><UploadId>local-upload</UploadId></Upload>
        <Upload><Key>${outside}</Key><UploadId>outside-upload</UploadId></Upload>
      </ListMultipartUploadsResult>`);
    } else if (url.searchParams.has('list-type')) {
      if (url.searchParams.has('max-keys')) return response.end('<ListBucketResult/>');
      if (url.searchParams.has('continuation-token')) {
        return response.end(`<ListBucketResult><Contents><Key>${nextObject}</Key></Contents></ListBucketResult>`);
      }
      response.end(`<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken>
        <Contents><Key>${object}</Key></Contents><Contents><Key>${outside}</Key></Contents></ListBucketResult>`);
    } else if (url.searchParams.has('uploadId')) {
      response.writeHead(204).end();
    } else {
      response.end('<DeleteResult/>');
    }
  });
  bucket.listen(0, '127.0.0.1');
  await once(bucket, 'listening');
  const storage = new R2Storage({
    endpoint: 'http://127.0.0.1:' + bucket.address().port, bucket: 'local-fixture',
    accessKeyId: 'local-key', secretAccessKey: 'local-secret',
  });
  try {
    await storage.purgeServer(serverId);
    assert.deepEqual(calls.map(call => call.method), ['GET', 'DELETE', 'GET', 'POST', 'GET', 'POST', 'GET', 'GET']);
    assert.equal(calls[0].url.searchParams.get('prefix'), prefix);
    assert.equal(calls[1].url.pathname, '/local-fixture/' + upload);
    assert.equal(calls[1].url.searchParams.get('uploadId'), 'local-upload');
    assert.equal(calls[2].url.searchParams.get('prefix'), prefix);
    assert.ok(calls[3].body.includes(object));
    assert.ok(!calls[3].body.includes(outside));
    assert.equal(calls[4].url.searchParams.get('continuation-token'), 'next');
    assert.ok(calls[5].body.includes(nextObject));
  } finally {
    storage.close();
    await new Promise(resolve => bucket.close(resolve));
  }
});
