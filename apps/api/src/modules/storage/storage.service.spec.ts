import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { ApiEnv } from '@barber/configuration';
import { StorageService } from './storage.service';

const env = (over: Partial<ApiEnv>) => ({ PORT: 3000, STORAGE_DRIVER: 'local', LOCAL_UPLOAD_DIR: 'var/uploads', S3_REGION: 'us-east-1', S3_FORCE_PATH_STYLE: false, ...over }) as ApiEnv;
const KEY = 'salons/0b543964-db8a-4bfb-8d13-2447909facea/logo/5e0f3a3c-1111-4c3e-9a7e-2f1d6b1e9c11.webp';

describe('StorageService', () => {
  it('builds public URLs from PUBLIC_UPLOADS_URL and only maps its own URLs back to keys', () => {
    const s = new StorageService(env({ PUBLIC_UPLOADS_URL: 'https://cdn.example.com/media/' }));
    expect(s.publicUrl(KEY)).toBe(`https://cdn.example.com/media/${KEY}`);
    expect(s.keyFromUrl(`https://cdn.example.com/media/${KEY}`)).toBe(KEY);
    expect(s.keyFromUrl(`https://elsewhere.example.com/media/${KEY}`)).toBeNull();
    expect(s.keyFromUrl('https://cdn.example.com/media/../../etc/passwd')).toBeNull();
    expect(s.keyFromUrl(null)).toBeNull();
  });

  it('defaults to this API’s /uploads for the local driver', () => {
    expect(new StorageService(env({ PORT: 4000 })).publicUrl(KEY)).toBe(`http://localhost:4000/uploads/${KEY}`);
  });

  it('s3 driver: puts the object with type and immutable caching, deletes by key, refuses bad keys', async () => {
    const s = new StorageService(env({ STORAGE_DRIVER: 's3', S3_BUCKET: 'barber-uploads', S3_ENDPOINT: 'http://localhost:9000', S3_FORCE_PATH_STYLE: true, PUBLIC_UPLOADS_URL: 'http://localhost:9000/barber-uploads' }));
    const sent: unknown[] = [];
    (s as unknown as { s3: { send: (c: unknown) => Promise<unknown> } }).s3 = { send: async (c) => { sent.push(c); return {}; } };

    const url = await s.put(KEY, Buffer.from('webp'), 'image/webp');
    expect(url).toBe(`http://localhost:9000/barber-uploads/${KEY}`);
    const put = sent[0] as PutObjectCommand;
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toMatchObject({ Bucket: 'barber-uploads', Key: KEY, ContentType: 'image/webp', CacheControl: 'public, max-age=31536000, immutable' });

    await s.remove(KEY);
    expect(sent[1]).toBeInstanceOf(DeleteObjectCommand);
    expect((sent[1] as DeleteObjectCommand).input).toEqual({ Bucket: 'barber-uploads', Key: KEY });

    await expect(s.put('../escape.webp', Buffer.from('x'), 'image/webp')).rejects.toThrow(/invalid storage key/);
    expect(sent).toHaveLength(2);
  });
});
