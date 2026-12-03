import fs from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../config/env';

export interface ObjectStorage {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

function safeKey(key: string): string {
  if (!/^[\w\-./]+$/.test(key) || key.includes('..')) throw new Error('Invalid storage key');
  return key;
}

class LocalStorage implements ObjectStorage {
  constructor(private readonly root: string) {}
  private resolve(key: string) {
    const p = path.resolve(this.root, safeKey(key));
    if (!p.startsWith(path.resolve(this.root))) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.resolve(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, data);
  }
  get(key: string) {
    return fs.readFile(this.resolve(key));
  }
  async delete(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

class S3Storage implements ObjectStorage {
  private client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(env.S3_ENDPOINT),
    credentials: env.S3_ACCESS_KEY_ID ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } : undefined,
  });
  async put(key: string, data: Buffer, contentType = 'application/octet-stream') {
    await this.client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: safeKey(key), Body: data, ContentType: contentType, ServerSideEncryption: 'AES256' }));
  }
  async get(key: string) {
    const out = await this.client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: safeKey(key) }));
    return Buffer.from(await out.Body!.transformToByteArray());
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: safeKey(key) }));
  }
}

export const storage: ObjectStorage = env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage(path.resolve(env.STORAGE_LOCAL_DIR));
