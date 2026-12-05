import os from 'node:os';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface R2StorageConfig {
  accountId?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucketName: string;
  nodeEnv?: string;
  localDevDir?: string;
}

export class ObjectStorageService {
  private readonly s3: S3Client | null;
  private readonly bucket: string;
  private readonly localFallbackDir: string | null;

  constructor(config: R2StorageConfig) {
    this.bucket = config.bucketName || 'replymate-uploads';
    const endpoint =
      config.endpoint ||
      (config.accountId ? `https://${config.accountId}.r2.cloudflarestorage.com` : '');

    if (endpoint && config.accessKeyId && config.secretAccessKey) {
      this.s3 = new S3Client({
        region: 'auto',
        endpoint,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
      this.localFallbackDir = null;
      return;
    }

    this.s3 = null;
    // Without R2, files go to a persistent folder outside the app's deploy
    // directory (Hostinger replaces that on every deploy): MEDIA_STORAGE_DIR,
    // or ~/replymate-media by default.
    this.localFallbackDir = path.resolve(
      config.localDevDir ??
        process.env.MEDIA_STORAGE_DIR ??
        path.join(os.homedir(), 'replymate-media'),
    );
  }

  isRemoteR2Enabled(): boolean {
    return this.s3 !== null;
  }

  async uploadBuffer(params: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ key: string; backend: 'r2' | 'local-dev' }> {
    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: params.key,
          Body: params.body,
          ContentType: params.contentType,
        }),
      );
      return { key: params.key, backend: 'r2' };
    }

    const fullPath = this.resolveSafeLocalPath(params.key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, params.body);
    return { key: params.key, backend: 'local-dev' };
  }

  async getSignedDownloadUrl(key: string, expiresInSeconds = 900): Promise<string | null> {
    if (!this.s3) {
      return null;
    }
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }

  async downloadBuffer(key: string): Promise<Buffer> {
    if (this.s3) {
      const response = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!response.Body) {
        throw new Error(`Empty R2 body for key ${key}`);
      }
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    }

    const fullPath = this.resolveSafeLocalPath(key);
    return fs.readFile(fullPath);
  }

  async deleteObject(key: string): Promise<void> {
    if (this.s3) {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      return;
    }
    if (this.localFallbackDir) {
      const fullPath = this.resolveSafeLocalPath(key);
      await fs.rm(fullPath, { force: true });
    }
  }

  private resolveSafeLocalPath(key: string): string {
    const base = this.localFallbackDir!;
    const resolved = path.resolve(base, key);
    if (!resolved.startsWith(base + path.sep)) {
      throw new Error('Invalid object storage key path.');
    }
    return resolved;
  }
}
