import path from 'node:path';
import type { Readable } from 'node:stream';
import { getVirusScanAdapter } from '../integrations/plugins/PluginRegistry';
import type { ScanResult, VirusScanAdapter } from '../integrations/virus-scan/VirusScanAdapter';
import { isFeatureEnabledCached } from '../db/repos/featureRepo';
import { Features } from '../db/codes';
import { log } from '../logging';

/** 'clean' proceeds to storage; 'infected'/'scan-unavailable' reject the upload. */
export type ScanOutcome = 'clean' | 'infected' | 'scan-unavailable';

/** The bytes to scan: in memory, or opened as a fresh stream. */
export type ScanSource = Buffer | (() => Readable);

/**
 * A stream it opens is destroyed once the scan settles, whether or not the scanner read it all. A
 * stream that fails fails the scan: a scanner may listen only after an await, and would then wait on
 * a stream already gone, while an unheard failure crashes the process.
 */
async function scanWith(
  scanner: VirusScanAdapter,
  source: ScanSource,
  filename: string,
): Promise<ScanResult> {
  if (Buffer.isBuffer(source)) return scanner.scanBuffer(source, { filename });
  const stream = source();
  const failed = new Promise<never>((_resolve, reject) => stream.on('error', reject));
  try {
    return await Promise.race([scanner.scanStream(stream, { filename }), failed]);
  } finally {
    stream.destroy();
  }
}

/**
 * Scan the incoming bytes when the antivirus feature is enabled. Fail-closed: only a 'clean'
 * verdict passes; any other verdict or a throwing adapter rejects the upload. When the feature is
 * off, uploads pass without scanning.
 */
export async function scanUpload(source: ScanSource, filename: string): Promise<ScanOutcome> {
  const enabled = await isFeatureEnabledCached(Features.antivirus, Date.now());
  if (!enabled) return 'clean';

  // Logs carry the extension only: an uploaded file's name can identify a person.
  const extension = path.extname(filename).toLowerCase();
  try {
    const result = await scanWith(getVirusScanAdapter(), source, filename);
    if (result.verdict === 'clean') return 'clean';
    if (result.verdict === 'infected') {
      log.warn(
        { extension, viruses: result.viruses, scannerCode: result.scannerCode },
        'Upload rejected: virus detected',
      );
      return 'infected';
    }
    log.error(
      {
        extension,
        scannerCode: result.scannerCode,
        verdict: result.verdict,
        message: result.message,
      },
      'Upload rejected: virus scan could not complete (fail-closed)',
    );
    return 'scan-unavailable';
  } catch (err) {
    log.error({ err, extension }, 'Upload rejected: virus scanner unavailable (fail-closed)');
    return 'scan-unavailable';
  }
}
