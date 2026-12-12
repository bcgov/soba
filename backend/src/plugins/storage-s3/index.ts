import * as Minio from 'minio';
import { createHash } from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type {
  StorageEngineAdapter,
  StoragePluginDefinition,
  UploadFileInput,
  UploadFileResult,
  GetFileResult,
} from '../../core/integrations/storage-engine/StorageEngineAdapter';
import { storageProfileEnvKey, type PluginConfigReader } from '../../core/config/pluginConfig';
import { isStoragePrefix } from '../../core/integrations/storage-engine/storageKey';
import { resolveTimeoutMs } from '../../core/http/httpClient';
import { log } from '../../core/logging';
import { objectKey, ownedKey } from './objectKey';
import { isS3RequestTimeout, timedTransport } from './timedTransport';

const CODE = 'storage-s3';
const PART_SIZE = 16 * 1024 * 1024;

type S3Operation = 'upload' | 'download' | 'delete' | 'readiness';

/**
 * S3-compatible (MinIO) storage plugin adapter.
 *
 * Config is read per storage profile, so keys use the STORAGE_PROFILE_<PROFILE>_ prefix
 * (e.g. STORAGE_PROFILE_DEFAULT_ENDPOINT), not a plugin-code prefix:
 * - ENDPOINT (http(s)://host[:port] or host)
 * - PORT (optional): for a URL without a port, else the scheme's default (443 or 80); for a host,
 *   else 9000
 * - USE_SSL (true/false): for a host only; a URL takes SSL from its scheme
 * - ACCESS_KEY
 * - SECRET_KEY
 * - BUCKET_NAME or BUCKET
 * - PREFIX (optional): root every object is stored under, e.g. `dev`
 * - TIMEOUT_MS (optional): longest a request may send or receive nothing before it fails; not a
 *   total deadline. Default HTTP_OUTBOUND_TIMEOUT_MS, else half of HTTP_ROUTE_TIMEOUT_MS
 *
 * Reads and deletes act only on refs in the profile's bucket and under its root.
 */
function createMinioAdapter(config: PluginConfigReader, profile?: string): StorageEngineAdapter {
  const endpointRaw = config.getRequired('ENDPOINT');
  const portRaw = config.getOptional('PORT');
  let endPointHost: string;
  let port: number;
  let useSSL: boolean;

  try {
    const parsed = new URL(endpointRaw);
    endPointHost = parsed.hostname;
    useSSL = parsed.protocol === 'https:';
    // URL leaves out the scheme's default port, so an https URL without one is 443, not 9000.
    port = Number(parsed.port || portRaw || (useSSL ? '443' : '80'));
  } catch {
    // Not a full URL, treat as host string
    endPointHost = endpointRaw;
    useSSL = (config.getOptional('USE_SSL') ?? 'false') === 'true';
    port = Number(portRaw ?? '9000');
  }

  const accessKey = config.getRequired('ACCESS_KEY');
  const secretKey = config.getRequired('SECRET_KEY');
  const bucket =
    config.getOptional('BUCKET') ??
    config.getOptional('BUCKET_NAME') ??
    config.getRequired('BUCKET_NAME');
  const root = config.getOptional('PREFIX');
  if (root !== undefined && !isStoragePrefix(root)) {
    throw new Error(`Invalid storage profile PREFIX '${root}'`);
  }
  const timeoutMs = resolveTimeoutMs(
    config.getOptionalNumber('TIMEOUT_MS'),
    profile ? storageProfileEnvKey(profile, 'TIMEOUT_MS') : 'STORAGE_PROFILE_<PROFILE>_TIMEOUT_MS',
  );

  const clientOptions: Minio.ClientOptions = {
    endPoint: endPointHost,
    port,
    useSSL,
    accessKey,
    secretKey,
    // Each part is held in memory while it uploads; minio's own choice for a large or unsized
    // stream runs to hundreds of MiB.
    partSize: PART_SIZE,
    transport: timedTransport(useSSL, timeoutMs),
  };
  const client = new Minio.Client(clientOptions);
  // For requests that send a stream: minio retries a failed request with the same body, and a
  // stream is spent after one send.
  const sendOnceClient = new Minio.Client({
    ...clientOptions,
    retryOptions: { disableRetry: true },
  });

  function logTimeout(operation: S3Operation): void {
    log.warn({ plugin: CODE, operation, timeoutMs }, 'S3 request timed out');
  }

  /**
   * Upload a stream, rejecting when the source fails or closes before its end; minio's upload
   * otherwise waits on such a source forever. A failed upload's parts are removed.
   */
  async function putStream(
    key: string,
    source: Readable,
    size: number | undefined,
    contentType: string,
  ): Promise<void> {
    let stop = (): void => undefined;
    const sourceFailed = new Promise<never>((_resolve, reject) => {
      const onError = (err: Error) => reject(err);
      const onClose = () => {
        if (!source.readableEnded) reject(new Error('Upload source closed before its end'));
      };
      source.once('error', onError);
      source.once('close', onClose);
      stop = () => {
        source.off('error', onError);
        source.off('close', onClose);
      };
    });
    try {
      await Promise.race([
        client.putObject(bucket, key, source, size, { 'Content-Type': contentType }),
        sourceFailed,
      ]);
    } catch (err) {
      source.destroy();
      await client.removeIncompleteUpload(bucket, key).catch((removeErr: unknown) => {
        log.warn({ err: removeErr, plugin: CODE }, 'Incomplete upload not removed');
      });
      throw err;
    } finally {
      stop();
    }
  }

  /**
   * Upload a payload that opens afresh as one request, holding no more than a stream's buffer
   * whatever its size. The first read gives the length and digests the request carries; the second
   * is sent.
   */
  async function putOpenable(
    key: string,
    open: () => Readable,
    contentType: string,
  ): Promise<void> {
    // Content-MD5 is MD5 by the S3 protocol: an integrity check S3 makes on the body it receives.
    // eslint-disable-next-line sonarjs/hashing
    const md5 = createHash('md5');
    // minio signs the body's SHA-256 over http, and leaves the body unsigned over https.
    const sha256 = sendOnceClient.enableSHA256 ? createHash('sha256') : null;
    let length = 0;
    for await (const chunk of open()) {
      const bytes = chunk as Buffer;
      md5.update(bytes);
      sha256?.update(bytes);
      length += bytes.length;
    }
    const res = await sendOnceClient.makeRequestStreamAsync(
      {
        method: 'PUT',
        bucketName: bucket,
        objectName: key,
        headers: {
          'Content-Type': contentType,
          'Content-Length': length,
          'Content-MD5': md5.digest('base64'),
        },
      },
      open(),
      sha256?.digest('hex') ?? '',
      [200],
      '',
    );
    res.resume();
    await finished(res);
  }

  function engineRefFor(key: string) {
    return `s3:${bucket}:${key}`;
  }

  function keyFor(engineFileRef: string): string | null {
    const key = ownedKey(engineFileRef, bucket, root);
    if (key === null) {
      log.warn({ plugin: CODE }, 'Stored ref is outside the profile bucket and root; ignored');
    }
    return key;
  }

  return {
    async readinessCheck() {
      try {
        const exists = await client.bucketExists(bucket);
        return { ok: exists };
      } catch (err: unknown) {
        if (isS3RequestTimeout(err)) logTimeout('readiness');
        return { ok: false, message: String(err) };
      }
    },

    async uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
      const key = objectKey(root, input);
      const contentType = input.contentType || 'application/octet-stream';
      try {
        if (input.buffer) {
          const stream = Readable.from(input.buffer);
          await client.putObject(bucket, key, stream, input.buffer.length, {
            'Content-Type': contentType,
          });
        } else if (input.open) {
          await putOpenable(key, input.open, contentType);
        } else if (input.stream) {
          await putStream(key, input.stream as Readable, input.size, contentType);
        } else if (input.sourceUrl) {
          // Implementation could fetch the source URL and stream into putObject.
          throw new Error('sourceUrl uploads are not supported by storage-s3 adapter');
        } else {
          throw new Error('Only buffer/stream uploads supported');
        }
      } catch (err) {
        if (isS3RequestTimeout(err)) logTimeout('upload');
        throw err;
      }
      return {
        engineFileRef: engineRefFor(key),
        publicUrl: undefined,
        metadata: { filename: input.filename },
      };
    },

    async getFile(engineFileRef: string): Promise<GetFileResult | null> {
      const key = keyFor(engineFileRef);
      if (key === null) return null;
      try {
        const stat = await client.statObject(bucket, key);
        const stream = await client.getObject(bucket, key);
        // A slow reader pauses the socket, which is not a stall.
        if (stream instanceof IncomingMessage) stream.socket?.setTimeout(0);
        return {
          engineFileRef,
          filename: key.split('/').pop() ?? key,
          contentType: stat.metaData?.['content-type'] as string | undefined,
          size: stat.size,
          createdAt: stat.lastModified?.toISOString(),
          downloadStream: stream,
        };
      } catch (err) {
        if (isS3RequestTimeout(err)) logTimeout('download');
        return null;
      }
    },

    async deleteFile(engineFileRef: string): Promise<void> {
      const key = keyFor(engineFileRef);
      if (key === null) return;
      try {
        await client.removeObject(bucket, key);
      } catch (err) {
        if (isS3RequestTimeout(err)) {
          logTimeout('delete');
          return;
        }
        // The error code only: the key holds the name.
        const code = (err as { code?: unknown }).code;
        log.warn({ plugin: CODE, code }, 'Stored file not deleted');
      }
    },
  };
}

export const storagePluginDefinition: StoragePluginDefinition = {
  code: CODE,
  createAdapter: createMinioAdapter,
};
