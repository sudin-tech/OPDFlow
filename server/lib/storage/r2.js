import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

function endpointFor(env) {
  return env.R2_ENDPOINT || `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
}

function makeClient(env, endpoint) {
  return new S3Client({
    region: 'auto',
    endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
  });
}

function safeDownloadName(name) {
  const cleaned = String(name || 'download').replace(/[\r\n"\\]/g, '_').slice(0, 120);
  return cleaned || 'download';
}

/** Cloudflare R2 adapter behind the same interface as the local adapter. */
export class R2StorageAdapter {
  constructor(env) {
    this.driver = 'r2';
    this.bucket = env.R2_BUCKET;
    const internalEndpoint = endpointFor(env);
    this.internalClient = makeClient(env, internalEndpoint);
    const publicEndpoint = env.R2_PUBLIC_ENDPOINT || internalEndpoint;
    this.signingClient =
      publicEndpoint === internalEndpoint ? this.internalClient : makeClient(env, publicEndpoint);
  }

  async createUploadUrl({ key, mimeType, sizeBytes, expiresInSeconds }) {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: mimeType,
      ContentLength: sizeBytes,
    });
    const url = await getSignedUrl(this.internalClient, command, { expiresIn: expiresInSeconds });
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    };
  }

  async createDownloadUrl({ key, expiresInSeconds, downloadName, mimeType }) {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(downloadName
        ? { ResponseContentDisposition: `attachment; filename="${safeDownloadName(downloadName)}"` }
        : {}),
      ...(mimeType ? { ResponseContentType: mimeType } : {}),
    });
    const url = await getSignedUrl(this.signingClient, command, { expiresIn: expiresInSeconds });
    return {
      url,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    };
  }

  async headObject({ key }) {
    try {
      const result = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        size: Number(result.ContentLength ?? 0),
        contentType: result.ContentType || 'application/octet-stream',
        etag: result.ETag || null,
      };
    } catch (error) {
      const status = error?.$metadata?.httpStatusCode;
      if (status === 404 || error?.name === 'NotFound' || error?.Code === 'NoSuchKey') return null;
      throw error;
    }
  }

  async getObjectBytes({ key, maxBytes = 1024 * 1024 }) {
    const result = await this.internalClient.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: `bytes=0-${Math.max(0, maxBytes - 1)}`,
      }),
    );
    if (typeof result.ContentLength === 'number' && result.ContentLength > maxBytes) {
      throw new Error('Stored object exceeds the allowed size.');
    }
    const bytes = Buffer.from(await result.Body.transformToByteArray());
    if (bytes.length > maxBytes) throw new Error('Stored object exceeds the allowed size.');
    return bytes;
  }

  async deleteObject({ key }) {
    await this.internalClient.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
