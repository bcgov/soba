import { Readable } from 'node:stream';
import NodeClam from 'clamscan';
import { parseNumberEnvValue } from '../../core/config/env';
import type {
  ScanResult,
  VirusScanAdapter,
  VirusScanPluginDefinition,
  VirusScanReadinessResult,
} from '../../core/integrations/virus-scan/VirusScanAdapter';
import type { PluginConfigReader } from '../../core/config/pluginConfig';
import { instreamScan } from './instream';
import { clamdVersion, signatureAgeProblem } from './version';

const CODE = 'virusscan-clamav';

const DEFAULT_URL = 'localhost:3310';
const DEFAULT_PORT = 3310;
const DEFAULT_TIMEOUT_MS = 60000;
const READINESS_TIMEOUT_MS = 5000;
const MAX_REPLY_LENGTH = 200;

interface ClamScanResponse {
  isInfected: boolean | null;
  viruses: string[];
  resultString?: string;
}

/** clamd is raw TCP, not HTTP — the "URL" is a host:port endpoint. Tolerates a
 *  tcp:// scheme and trailing path; missing port falls back to defaultPort. */
export function parseClamavUrl(raw: string, defaultPort: number): { host: string; port: number } {
  const withoutScheme = raw.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const hostPort = withoutScheme.split('/')[0];
  const colon = hostPort.lastIndexOf(':');
  if (colon === -1) return { host: hostPort, port: defaultPort };
  return { host: hostPort.slice(0, colon), port: parseNumberEnvValue(hostPort.slice(colon + 1)) };
}

/** clamscan surfaces a detection as a rejected promise carrying the virus list. */
function resultFromError(err: unknown): ScanResult | null {
  const data = (err as { data?: { viruses?: string[] } })?.data;
  if (data && Array.isArray(data.viruses) && data.viruses.length > 0) {
    return { verdict: 'infected', viruses: data.viruses, scannerCode: CODE };
  }
  return null;
}

function noVerdict(reply: string): ScanResult {
  const shown = reply.slice(0, MAX_REPLY_LENGTH);
  const message = shown
    ? `ClamAV scan ended without a verdict: ${shown}`
    : 'ClamAV scan ended without a verdict (empty reply)';
  return { verdict: 'error', viruses: [], scannerCode: CODE, message };
}

function toScanResult(res: ClamScanResponse): ScanResult {
  if (res.isInfected === true) {
    return { verdict: 'infected', viruses: res.viruses ?? [], scannerCode: CODE };
  }
  if (res.isInfected === false) {
    return { verdict: 'clean', viruses: [], scannerCode: CODE };
  }
  return noVerdict((res.resultString ?? '').replaceAll('\0', '').trim());
}

/**
 * clamd's INSTREAM reply: `stream: <name> FOUND` for each detection, else `stream: OK`, ended by a
 * NUL. Clean only when the whole stream was sent and the whole reply says OK; anything else has no
 * verdict.
 */
function verdictFromReply(raw: string, sent: boolean): ScanResult {
  const lines = raw
    .split(/[\0\r\n]/)
    .map((line) => line.trim())
    .filter(Boolean);
  const found = lines
    .filter((line) => line.endsWith(' FOUND') && line.includes(': '))
    .map((line) => line.slice(line.indexOf(': ') + 2, -' FOUND'.length).trim());
  if (found.length > 0) {
    return { verdict: 'infected', viruses: [...new Set(found)], scannerCode: CODE };
  }
  if (sent && raw.endsWith('\0') && lines.length > 0 && lines.every((l) => l.endsWith(': OK'))) {
    return { verdict: 'clean', viruses: [], scannerCode: CODE };
  }
  return noVerdict(lines.join(' '));
}

function createClamavVirusScanAdapter(config: PluginConfigReader): VirusScanAdapter {
  const { host, port } = parseClamavUrl(config.getOptional('URL') ?? DEFAULT_URL, DEFAULT_PORT);
  const timeoutRaw = config.getOptional('TIMEOUT_MS');
  const timeout = timeoutRaw ? parseNumberEnvValue(timeoutRaw) : DEFAULT_TIMEOUT_MS;
  // Zero would wait on clamd forever, holding the upload's slot.
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error(
      `PLUGIN_VIRUSSCAN_CLAMAV_TIMEOUT_MS must be a positive number of milliseconds, got ${timeoutRaw}`,
    );
  }

  // Remote clamd over TCP; no local-binary fallback.
  const buildInitOptions = (): NodeClam.Options => ({
    clamdscan: { host, port, timeout, localFallback: false },
    preference: 'clamdscan',
  });

  // Memoize the client; clear a failed init so the next call retries. init() mutates the
  // options it's given (it deletes the clamdscan key), so pass a fresh object each time —
  // otherwise a retry after a failed init would lose host/port and fail as "no scanner".
  let clamPromise: Promise<NodeClam> | null = null;
  const getClam = (): Promise<NodeClam> => {
    clamPromise ??= new NodeClam().init(buildInitOptions()).catch((err) => {
      clamPromise = null;
      throw err;
    });
    return clamPromise;
  };

  const errorResult = (err: unknown): ScanResult => ({
    verdict: 'error',
    viruses: [],
    scannerCode: CODE,
    message: err instanceof Error ? err.message : String(err),
  });

  const runScan = async (stream: Readable): Promise<ScanResult> => {
    try {
      const { reply, sent } = await instreamScan({ host, port, timeoutMs: timeout }, stream);
      return verdictFromReply(reply, sent);
    } catch (err) {
      return errorResult(err);
    }
  };

  return {
    scanStream(stream: Readable): Promise<ScanResult> {
      return runScan(stream);
    },

    scanBuffer(data: Buffer): Promise<ScanResult> {
      return runScan(Readable.from(data));
    },

    async scanFile(path: string): Promise<ScanResult> {
      try {
        const clam = await getClam();
        const res = (await clam.scanFile(path)) as ClamScanResponse;
        return toScanResult(res);
      } catch (err) {
        return resultFromError(err) ?? errorResult(err);
      }
    },

    async ping(): Promise<boolean> {
      try {
        const clam = await getClam();
        const socket = await clam.ping();
        socket.destroy();
        return true;
      } catch {
        return false;
      }
    },

    // Old signatures are reported, not failed: clamd still scans with them. The connection error is
    // left out, as it names clamd's address and readiness is public.
    async readinessCheck(): Promise<VirusScanReadinessResult> {
      const timeoutMs = Math.min(timeout, READINESS_TIMEOUT_MS);
      const version = await clamdVersion({ host, port, timeoutMs }).catch(() => '');
      if (!version.startsWith('ClamAV ')) return { ok: false, message: 'ClamAV did not answer' };
      return { ok: true, message: signatureAgeProblem(version, Date.now()) };
    },
  };
}

export const virusScanPluginDefinition: VirusScanPluginDefinition = {
  code: CODE,
  createAdapter: createClamavVirusScanAdapter,
};
