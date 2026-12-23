import { createHash, randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { AppError } from '../../lib/app-error.js';
import type { ResumeStorage } from './storage.js';

type Scan = 'clean' | 'infected';
const unavailable = () =>
  new AppError(
    503,
    'RESUME_STORAGE_UNAVAILABLE',
    'Private resume storage or scanning is temporarily unavailable.',
  );
const keyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uploadCap = 10 * 1024 * 1024;

export function clamScanner(path: string) {
  async function command(bytes?: Buffer): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ path });
      let response = '';
      const timer = setTimeout(() => finish(), 5000);
      function finish(value?: string) {
        clearTimeout(timer);
        socket.destroy();
        if (value) resolve(value);
        else reject(unavailable());
      }
      socket.on('error', () => finish());
      socket.on('end', () => finish());
      socket.on('data', (chunk: Buffer) => {
        response += chunk.toString('ascii');
        if (response.length > 512) return finish();
        const end = response.indexOf('\0');
        if (end >= 0) finish(response.slice(0, end));
      });
      socket.on('connect', () => {
        if (!bytes) {
          socket.write('zPING\0');
          return;
        }
        const length = Buffer.alloc(4);
        length.writeUInt32BE(bytes.length);
        socket.write('zINSTREAM\0');
        socket.write(length);
        socket.write(bytes);
        socket.write(Buffer.alloc(4));
      });
    });
  }
  return {
    async ready() {
      return (await command()) === 'PONG';
    },
    async scan(bytes: Buffer): Promise<Scan> {
      const reply = await command(bytes);
      if (reply === 'stream: OK') return 'clean';
      if (/^stream: .+ FOUND$/.test(reply)) return 'infected';
      throw unavailable();
    },
  };
}

export type PrivateStorage = ResumeStorage & { managed: true; ready(): Promise<boolean> };
export function privateResumeStorage(
  settings: { bucket: string; region: string; kmsKey: string; scanner: string },
  client: Pick<S3Client, 'send'> = new S3Client({
    region: settings.region,
    maxAttempts: 1,
    ignoreConfiguredEndpointUrls: true,
  }),
  scanner = clamScanner(settings.scanner),
): PrivateStorage {
  const Bucket = settings.bucket;
  const keyIn = (key: string, prefix: 'quarantine' | 'private') => {
    if (!keyPattern.test(key)) throw unavailable();
    return 'talentflow/' + prefix + '/' + key;
  };
  const deadline = () => ({ abortSignal: AbortSignal.timeout(5000) });
  async function del(key: string, prefix: 'quarantine' | 'private') {
    await client.send(new DeleteObjectCommand({ Bucket, Key: keyIn(key, prefix) }), deadline());
  }
  let active = 0;
  let probe: { until: number; value: Promise<boolean> } | undefined;
  return {
    managed: true,
    ready() {
      if (!probe || probe.until <= Date.now())
        probe = {
          until: Date.now() + 10_000,
          value: Promise.all([
            client.send(new HeadBucketCommand({ Bucket }), deadline()),
            scanner.ready(),
          ])
            .then(([, healthy]) => healthy)
            .catch(() => false),
        };
      return probe.value;
    },
    async put(bytes) {
      if (active >= 2 || !bytes.length || bytes.length > uploadCap) throw unavailable();
      active++;
      const key = randomUUID();
      const payload = {
        Bucket,
        Body: bytes,
        ServerSideEncryption: 'aws:kms' as const,
        SSEKMSKeyId: settings.kmsKey,
        ContentType: 'application/pdf',
        CacheControl: 'private, no-store',
        ChecksumSHA256: createHash('sha256').update(bytes).digest('base64'),
      };
      try {
        await client.send(
          new PutObjectCommand({ ...payload, Key: keyIn(key, 'quarantine') }),
          deadline(),
        );
        if ((await scanner.scan(bytes)) !== 'clean')
          throw new AppError(
            422,
            'RESUME_SCAN_REJECTED',
            'The resume was rejected by malware screening.',
          );
        await client.send(
          new PutObjectCommand({ ...payload, Key: keyIn(key, 'private') }),
          deadline(),
        );
        return key;
      } catch (error) {
        await del(key, 'private').catch(() => undefined);
        if (error instanceof AppError) throw error;
        throw unavailable();
      } finally {
        await del(key, 'quarantine').catch(() => undefined);
        active--;
      }
    },
    async read(key, size) {
      if (!Number.isInteger(size) || size < 1 || size > uploadCap) throw unavailable();
      try {
        const result = await client.send(
          new GetObjectCommand({ Bucket, Key: keyIn(key, 'private') }),
          deadline(),
        );
        const body = result.Body as AsyncIterable<Uint8Array> & { destroy?: () => void };
        try {
          if (!body || result.ContentLength !== size) throw unavailable();
          let length = 0;
          const chunks: Uint8Array[] = [];
          for await (const chunk of body) {
            length += chunk.byteLength;
            if (length > size) throw unavailable();
            chunks.push(chunk);
          }
          if (length !== size) throw unavailable();
          return Buffer.concat(chunks, length);
        } finally {
          body?.destroy?.();
        }
      } catch {
        throw unavailable();
      }
    },
    async remove(key) {
      try {
        await del(key, 'private');
      } catch {
        throw unavailable();
      }
    },
  };
}
