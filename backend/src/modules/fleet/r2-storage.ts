import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListPartsCommand,
  PutObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

type R2Configuration = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
type Part = { PartNumber: number; ETag: string };
const objectPattern = /^vpshub-(?:transfers|probe)\/[a-f\d-]{36}\/[a-f\d-]{36}$/i;
const urlLifetime = 300;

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
      expiresIn: 1200, signableHeaders: new Set(['if-none-match']),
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

  abort(key: string, uploadId: string) {
    return this.client.send(new AbortMultipartUploadCommand({ ...this.object(key), UploadId: uploadId }), {
      abortSignal: AbortSignal.timeout(10_000),
    });
  }

  close() {
    this.client.destroy();
  }
}
