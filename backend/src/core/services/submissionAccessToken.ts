import crypto from 'node:crypto';

export interface SubmissionAccessTokenPayload {
  submissionId: string;
  expiryMs: number;
}

/**
 * Service for creating and validating stateless submission access tokens.
 * Tokens are HMAC-SHA256 signed and include an absolute expiration timestamp.
 * Format: submissionId.expiryUnixMilliseconds.hexHmacSignature
 */
export class SubmissionAccessTokenService {
  private readonly secret: Buffer;
  private readonly lifetimeMs: number;

  constructor(secret?: string, lifetimeMs?: number) {
    // Load from environment if not provided
    this.secret = this.loadSecret(secret);
    if (lifetimeMs !== undefined) {
      this.lifetimeMs = this.validateLifetime(lifetimeMs);
    } else {
      this.lifetimeMs = this.loadLifetime();
    }
  }

  private loadSecret(envSecret?: string): Buffer {
    const secretStr = envSecret || process.env.SUBMISSION_ACCESS_TOKEN_SECRET;
    if (!secretStr) {
      throw new Error('SUBMISSION_ACCESS_TOKEN_SECRET environment variable is required');
    }

    // Try to decode as base64 first (most likely format)
    let buffer: Buffer;

    // Check if it looks like base64 (has padding and proper format)
    const isLikelyBase64 = /^[A-Za-z0-9+/]+=*$/.test(secretStr);

    if (isLikelyBase64 && secretStr.length % 4 === 0) {
      try {
        const decoded = Buffer.from(secretStr, 'base64');
        // If decode was successful, re-encode and check it matches, AND the decoded result is at least 32 bytes
        if (decoded.toString('base64') === secretStr && decoded.length >= 32) {
          buffer = decoded;
        } else {
          buffer = Buffer.from(secretStr, 'utf8');
        }
      } catch {
        buffer = Buffer.from(secretStr, 'utf8');
      }
    } else {
      buffer = Buffer.from(secretStr, 'utf8');
    }

    if (buffer.length < 32) {
      throw new Error(
        `SUBMISSION_ACCESS_TOKEN_SECRET must be at least 32 bytes; got ${buffer.length}`,
      );
    }

    return buffer;
  }

  private loadLifetime(): number {
    const lifetimeStr = process.env.SUBMISSION_ACCESS_TOKEN_LIFETIME_MS;
    if (!lifetimeStr) {
      throw new Error('SUBMISSION_ACCESS_TOKEN_LIFETIME_MS environment variable is required');
    }

    const lifetime = Number.parseInt(lifetimeStr, 10);
    return this.validateLifetime(lifetime);
  }

  private validateLifetime(lifetime: number): number {
    if (!Number.isInteger(lifetime) || lifetime <= 0) {
      throw new Error('SUBMISSION_ACCESS_TOKEN_LIFETIME_MS must be a positive integer');
    }
    return lifetime;
  }

  /**
   * Generate a new access token for a submission.
   * @param submissionId The submission ID to include in the token
   * @returns Token string in format: submissionId.expiryMs.hmacSignature
   */
  generate(submissionId: string): string {
    if (!submissionId || typeof submissionId !== 'string') {
      throw new Error('submissionId is required');
    }

    const now = Date.now();
    const expiryMs = now + this.lifetimeMs;
    const payload = `${submissionId}|${expiryMs}`;

    const hmac = crypto.createHmac('sha256', this.secret).update(payload).digest('hex');

    return `${submissionId}.${expiryMs}.${hmac}`;
  }

  /**
   * Extract the expiration timestamp from a token without validating it.
   * Useful for getting the expiry time before validation or for including in responses.
   * @param token The token string to parse
   * @returns The expiry timestamp in milliseconds, or null if the token format is invalid
   */
  getExpiryFromToken(token: string): number | null {
    if (!token || typeof token !== 'string') {
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }

    const expiryStr = parts[1];
    if (!expiryStr) {
      return null;
    }

    const expiryMs = Number(expiryStr);
    if (!Number.isInteger(expiryMs) || expiryMs <= 0) {
      return null;
    }

    return expiryMs;
  }

  /**
   * Validate and parse a token, returning the submission ID if valid.
   * Uses timing-safe comparison to prevent timing attacks.
   * @param token The token string to validate
   * @returns The submission ID if valid, null if invalid or expired
   */
  validate(token: string): string | null {
    if (!token || typeof token !== 'string') {
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return null;
    }

    const [submissionId, expiryStr, providedHmac] = parts;

    if (!submissionId || !expiryStr || !providedHmac) {
      return null;
    }

    // Parse expiry timestamp
    const expiryMs = Number(expiryStr);
    if (!Number.isInteger(expiryMs) || expiryMs <= 0) {
      return null;
    }

    // Check expiration
    if (Date.now() > expiryMs) {
      return null;
    }

    // Verify signature using timing-safe comparison
    const payload = `${submissionId}|${expiryMs}`;
    const expectedHmac = crypto.createHmac('sha256', this.secret).update(payload).digest('hex');

    // Use timingSafeEqual to prevent timing attacks
    if (!this.timingSafeEqual(providedHmac, expectedHmac)) {
      return null;
    }

    return submissionId;
  }

  /**
   * Timing-safe comparison of two strings.
   * Compares all characters even after finding a mismatch.
   * Protects against timing attacks.
   */
  private timingSafeEqual(a: string, b: string): boolean {
    // Convert to buffers first
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');

    // If lengths differ, return false but do constant-time comparison anyway
    if (bufA.length !== bufB.length) {
      // Constant-time comparison for unequal lengths
      // Loop through minimum length without early return to avoid timing leaks
      const minLen = Math.min(bufA.length, bufB.length);
      let mismatch = 0;
      for (let i = 0; i < minLen; i++) {
        mismatch |= bufA[i]! ^ bufB[i]!;
      }
      return mismatch === 0 && bufA.length === bufB.length;
    }

    // Equal length: use Node's built-in timing-safe comparison
    try {
      return crypto.timingSafeEqual(bufA, bufB);
    } catch {
      return false;
    }
  }
}

// Singleton instance
let instance: SubmissionAccessTokenService | null = null;

/**
 * Get or create the singleton token service.
 * Throws if environment variables are not properly configured.
 */
export function getSubmissionAccessTokenService(): SubmissionAccessTokenService {
  instance ??= new SubmissionAccessTokenService();
  return instance;
}

/**
 * Reset the singleton (primarily for testing).
 */
export function resetSubmissionAccessTokenService(): void {
  instance = null;
}
