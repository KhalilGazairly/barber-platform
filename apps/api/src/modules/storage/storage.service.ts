import { promises as fs } from 'fs';
import * as path from 'path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ApiEnv } from '@barber/configuration';
import { ENV } from '../../config/env';

/** Keys look like `salons/<uuid>/staff/<uuid>/<uuid>.webp`: no dots in segments, no traversal. */
const KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*\/[a-z0-9-]+\.(webp|jpg|png)$/;

/**
 * Object storage for uploaded images. Drivers:
 *  - local: writes under LOCAL_UPLOAD_DIR; the API serves that folder at /uploads
 *    (development and tests; env validation refuses it in production)
 *  - s3:    any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO). Objects are
 *    written with a public-read-friendly cache header; the bucket (or a CDN in
 *    front of it) must serve PUBLIC_UPLOADS_URL.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger('Storage');
  private readonly s3?: S3Client;

  constructor(@Inject(ENV) private readonly env: ApiEnv) {
    if (env.STORAGE_DRIVER === 's3') {
      this.s3 = new S3Client({
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT || undefined,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        // Without explicit keys the SDK's default chain applies (IAM role, env, profile).
        credentials: env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
          ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
          : undefined,
      });
    }
  }

  /** Absolute folder the local driver writes to (and the API serves). */
  get localDir(): string {
    return path.resolve(process.cwd(), this.env.LOCAL_UPLOAD_DIR);
  }

  get publicBaseUrl(): string {
    return (this.env.PUBLIC_UPLOADS_URL ?? `http://localhost:${this.env.PORT}/uploads`).replace(/\/+$/, '');
  }

  publicUrl(key: string): string {
    return `${this.publicBaseUrl}/${key}`;
  }

  /** The storage key behind one of our public URLs, or null for any other URL. */
  keyFromUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    const prefix = `${this.publicBaseUrl}/`;
    if (!url.startsWith(prefix)) return null;
    const key = url.slice(prefix.length);
    return KEY_PATTERN.test(key) ? key : null;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<string> {
    this.assertKey(key);
    if (this.s3) {
      await this.s3.send(new PutObjectCommand({
        Bucket: this.env.S3_BUCKET, Key: key, Body: body, ContentType: contentType,
        // keys are unique per upload, so the object never changes
        CacheControl: 'public, max-age=31536000, immutable',
      }));
    } else {
      const file = path.join(this.localDir, key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
    }
    return this.publicUrl(key);
  }

  /** Best effort: a leftover object costs storage, never correctness. */
  async remove(key: string): Promise<void> {
    try {
      this.assertKey(key);
      if (this.s3) await this.s3.send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
      else await fs.rm(path.join(this.localDir, key), { force: true });
    } catch (e) {
      this.logger.warn(`could not delete ${key}: ${(e as Error).message}`);
    }
  }

  private assertKey(key: string): void {
    if (!KEY_PATTERN.test(key)) throw new Error(`invalid storage key: ${key}`);
  }
}
