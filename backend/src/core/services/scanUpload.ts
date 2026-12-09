import path from 'node:path';
import { getVirusScanAdapter } from '../integrations/plugins/PluginRegistry';
import { isFeatureEnabledCached } from '../db/repos/featureRepo';
import { Features } from '../db/codes';
import { log } from '../logging';

/** 'clean' proceeds to storage; 'infected'/'scan-unavailable' reject the upload. */
export type ScanOutcome = 'clean' | 'infected' | 'scan-unavailable';

/**
 * Scan the incoming bytes when the antivirus feature is enabled. Fail-closed: only a 'clean'
 * verdict passes; any other verdict or a throwing adapter rejects the upload. When the feature is
 * off, uploads pass without scanning.
 */
export async function scanUpload(buffer: Buffer, filename: string): Promise<ScanOutcome> {
  const enabled = await isFeatureEnabledCached(Features.antivirus, Date.now());
  if (!enabled) return 'clean';

  // Logs carry the extension only: an uploaded file's name can identify a person.
  const extension = path.extname(filename).toLowerCase();
  try {
    const result = await getVirusScanAdapter().scanBuffer(buffer, { filename });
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
