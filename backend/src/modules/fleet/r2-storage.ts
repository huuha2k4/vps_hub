import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand,
  ListMultipartUploadsCommand, ListObjectsV2Command, ListPartsCommand,
  PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';

type R2Configuration = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
type Part = { PartNumber: number; ETag: string };
const objectPattern = /^vpshub-(?:transfers|probe)\/[a-f\d-]{36}\/[a-f\d-]{36}$/i;
const urlLifetime = 300;
const exportUrlLifetime = 1200;
// Allow an upload started before URL expiry to run for the transfer task's full time budget.
export const finalStagingSweepDelayMs = (exportUrlLifetime + 900 + 60) * 1000;

export function readR2Configuration(env = process.env): R2Configuration | undefined {
  const endpoint = env.FILE_TRANSFER_R2_ENDPOINT?.trim();
  const bucket = env.FILE_TRANSFER_R2_BUCKET?.trim();
  const accessKeyId = env.FILE_TRANSFER_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.FILE_TRANSFER_R2_SECRET_ACCESS_KEY?.trim();
  if (!(endpoint || bucket || accessKeyId || secretAccessKey)) return undefined;
  if (!endpoint || !/^https:\/\/[a-f\d]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/i.test(endpoint)
    || !bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) {
    throw new Error('Invalid FILE_TRANSFER_R2 configuration');
  }
  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

export class R2Storage {
  private readonly client: S3Client;

  constructor(private readonly config: R2Configuration) {
    this.client = new S3Client({
      region: 'auto', endpoint: config.endpoint, forcePathStyle: true, maxAttempts: 2,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  get cleanupTarget() {
    return createHash('sha256').update(`${this.config.endpoint.replace(/\/$/, '')}/${this.config.bucket}`).digest('hex');
  }

  private object(key: string) {
    if (!objectPattern.test(key)) throw new Error('Invalid temporary object key');
    return { Bucket: this.config.bucket, Key: key };
  }

  putURL(key: string, size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > 1024 ** 3) throw new Error('Invalid object size');
    return getSignedUrl(this.client, new PutObjectCommand({ ...this.object(key), ContentLength: size, IfNoneMatch: '*' }), {
      expiresIn: urlLifetime, signableHeaders: new Set(['content-length', 'if-none-match']),
    });
  }

  exportURL(key: string) {
    return getSignedUrl(this.client, new PutObjectCommand({ ...this.object(key), IfNoneMatch: '*' }), {
      expiresIn: exportUrlLifetime, signableHeaders: new Set(['if-none-match']),
    });
  }

  getURL(key: string, name?: string, lifetime = urlLifetime) {
    const safeName = name ? encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16)) : '';
    return getSignedUrl(this.client, new GetObjectCommand({
      ...this.object(key), ResponseContentDisposition: safeName ? "attachment; filename*=UTF-8''" + safeName : 'attachment',
      ResponseCacheControl: 'no-store',
    }), { expiresIn: lifetime });
  }

  empty(key: string) {
    return this.client.send(new PutObjectCommand({ ...this.object(key), ContentLength: 0, IfNoneMatch: '*', Body: '' }),
      { abortSignal: AbortSignal.timeout(10_000) });
  }

  head(key: string) {
    return this.client.send(new HeadObjectCommand(this.object(key)), { abortSignal: AbortSignal.timeout(10_000) });
  }

  delete(key: string) {
    return this.client.send(new DeleteObjectCommand(this.object(key)), { abortSignal: AbortSignal.timeout(10_000) });
  }

  begin(key: string) {
    return this.client.send(new CreateMultipartUploadCommand(this.object(key)), { abortSignal: AbortSignal.timeout(10_000) });
  }

  partURL(key: string, uploadId: string, part: number, size: number) {
    if (!Number.isInteger(part) || part < 1 || part > 128 || !Number.isSafeInteger(size) || size < 1 || size > 16 * 1024 ** 2) {
      throw new Error('Invalid part');
    }
    return getSignedUrl(this.client, new UploadPartCommand({
      ...this.object(key), UploadId: uploadId, PartNumber: part, ContentLength: size,
    }), { expiresIn: urlLifetime, signableHeaders: new Set(['content-length']) });
  }

  listParts(key: string, uploadId: string) {
    return this.client.send(new ListPartsCommand({ ...this.object(key), UploadId: uploadId }), {
      abortSignal: AbortSignal.timeout(10_000),
    });
  }

  complete(key: string, uploadId: string, parts: Part[]) {
    return this.client.send(new CompleteMultipartUploadCommand({
      ...this.object(key), UploadId: uploadId, MultipartUpload: { Parts: parts }, IfNoneMatch: '*',
    }), { abortSignal: AbortSignal.timeout(10_000) });
  }

  abort(key: string, uploadId: string, abortSignal = AbortSignal.timeout(10_000)) {
    return this.client.send(new AbortMultipartUploadCommand({ ...this.object(key), UploadId: uploadId }), {
      abortSignal,
    });
  }

  async purgeServer(serverId: string) {
    const prefix = `vpshub-transfers/${serverId}/`;
    const scope = { Bucket: this.config.bucket, Prefix: prefix };
    const abortSignal = AbortSignal.timeout(5_000);
    const inScope = (key?: string): key is string => Boolean(key?.startsWith(prefix) && objectPattern.test(key));
    let keyMarker: string | undefined;
    let uploadIdMarker: string | undefined;
    do {
      const page = await this.client.send(new ListMultipartUploadsCommand({
        ...scope, MaxUploads: 25, KeyMarker: keyMarker, UploadIdMarker: uploadIdMarker,
      }), { abortSignal });
      await Promise.all((page.Uploads ?? []).map(async ({ Key, UploadId }) => {
        if (!inScope(Key) || !UploadId) return;
        await this.abort(Key, UploadId, abortSignal).catch(error => {
          if (error.$metadata?.httpStatusCode !== 404) throw error;
        });
      }));
      keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
      uploadIdMarker = page.IsTruncated ? page.NextUploadIdMarker : undefined;
      if (page.IsTruncated && !keyMarker) throw new Error('Missing R2 multipart continuation');
    } while (keyMarker);

    let continuation: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ ...scope, ContinuationToken: continuation }), { abortSignal });
      const objects = (page.Contents ?? []).flatMap(({ Key }) => inScope(Key) ? [{ Key }] : []);
      if (objects.length) {
        const deleted = await this.client.send(new DeleteObjectsCommand({
          Bucket: scope.Bucket, Delete: { Objects: objects, Quiet: true },
        }), { abortSignal });
        if (deleted.Errors?.length) throw new Error('Incomplete R2 object cleanup');
      }
      continuation = page.NextContinuationToken;
      if (page.IsTruncated && !continuation) throw new Error('Missing R2 object continuation');
    } while (continuation);

    const [remainingUploads, remainingObjects] = await Promise.all([
      this.client.send(new ListMultipartUploadsCommand({ ...scope, MaxUploads: 1 }), { abortSignal }),
      this.client.send(new ListObjectsV2Command({ ...scope, MaxKeys: 1 }), { abortSignal }),
    ]);
    if (remainingUploads.IsTruncated || remainingUploads.Uploads?.length ||
        remainingObjects.IsTruncated || remainingObjects.Contents?.length) throw new Error('R2 staging is not empty');
  }

  close() {
    this.client.destroy();
  }
}
