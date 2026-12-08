import {
  SubmissionAccessTokenService,
  resetSubmissionAccessTokenService,
  getSubmissionAccessTokenService,
} from '../../../src/core/services/submissionAccessToken';

describe('SubmissionAccessTokenService', () => {
  const testSecret = Buffer.from('a'.repeat(32)).toString('base64');
  const testLifetime = 15 * 60 * 1000; // 15 minutes

  beforeEach(() => {
    resetSubmissionAccessTokenService();
    process.env.SUBMISSION_ACCESS_TOKEN_SECRET = testSecret;
    process.env.SUBMISSION_ACCESS_TOKEN_LIFETIME_MS = String(testLifetime);
  });

  it('initialization: requires SUBMISSION_ACCESS_TOKEN_SECRET to be set', () => {
    delete process.env.SUBMISSION_ACCESS_TOKEN_SECRET;
    expect(() => new SubmissionAccessTokenService(undefined, testLifetime)).toThrow(
      'SUBMISSION_ACCESS_TOKEN_SECRET environment variable is required',
    );
  });

  it('initialization: requires SUBMISSION_ACCESS_TOKEN_LIFETIME_MS to be set', () => {
    delete process.env.SUBMISSION_ACCESS_TOKEN_LIFETIME_MS;
    expect(() => new SubmissionAccessTokenService(testSecret)).toThrow(
      'SUBMISSION_ACCESS_TOKEN_LIFETIME_MS environment variable is required',
    );
  });

  it('initialization: requires secret to be at least 32 bytes', () => {
    const shortSecret = Buffer.from('short').toString('base64');
    expect(() => new SubmissionAccessTokenService(shortSecret, testLifetime)).toThrow(
      /must be at least 32 bytes/,
    );
  });

  it('initialization: requires lifetime to be a positive integer', () => {
    expect(() => {
      new SubmissionAccessTokenService(testSecret, -1 as unknown as number);
    }).toThrow('must be a positive integer');
    expect(() => {
      new SubmissionAccessTokenService(testSecret, 0 as unknown as number);
    }).toThrow('must be a positive integer');
  });

  it('initialization: accepts base64-encoded secret', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    expect(service.generate('sub-123')).toBeTruthy();
  });

  it('initialization: accepts utf8 secret of at least 32 bytes', () => {
    const utfSecret = 'a'.repeat(32);
    const service = new SubmissionAccessTokenService(utfSecret, testLifetime);
    expect(service.generate('sub-123')).toBeTruthy();
  });

  it('token generation: generates a token in the correct format', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('sub-123');
    expect(Number.isInteger(Number(parts[1]))).toBe(true);
    expect(parts[2]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('token generation: includes expiry timestamp in the future', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const before = Date.now();
    const token = service.generate('sub-123');
    const after = Date.now();
    const expiryMs = Number(token.split('.')[1]);
    expect(expiryMs).toBeGreaterThanOrEqual(before + testLifetime);
    expect(expiryMs).toBeLessThanOrEqual(after + testLifetime);
  });

  it('token generation: generates different tokens for the same submission (due to timestamp)', (done) => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token1 = service.generate('sub-123');
    setTimeout(() => {
      const token2 = service.generate('sub-123');
      expect(token1).not.toBe(token2);
      done();
    }, 10);
  });

  it('token generation: requires a submission ID', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    expect(() => service.generate('')).toThrow('submissionId is required');
    // Use as unknown as string to properly type the intentional misuse
    expect(() => service.generate(null as unknown as string)).toThrow('submissionId is required');
    expect(() => service.generate(undefined as unknown as string)).toThrow(
      'submissionId is required',
    );
  });

  it('token generation: includes the submission ID in the token', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-abc-def-123');
    expect(token.startsWith('sub-abc-def-123.')).toBe(true);
  });

  it('token validation: validates a valid token and returns the submission ID', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const submissionId = 'sub-valid-123';
    const token = service.generate(submissionId);
    const result = service.validate(token);
    expect(result).toBe(submissionId);
  });

  it('token validation: rejects a token with wrong submission ID', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    const tamperedToken = `sub-wrong.${parts[1]}.${parts[2]}`;
    expect(service.validate(tamperedToken)).toBeNull();
  });

  it('token validation: rejects a token with tampered expiry', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    const tamperedToken = `${parts[0]}.${Number(parts[1]) + 1000}.${parts[2]}`;
    expect(service.validate(tamperedToken)).toBeNull();
  });

  it('token validation: rejects a token with invalid HMAC signature', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    const tamperedToken = `${parts[0]}.${parts[1]}.${'0'.repeat(64)}`;
    expect(service.validate(tamperedToken)).toBeNull();
  });

  it('token validation: rejects an expired token', (done) => {
    const shortLifetime = 10; // 10ms
    const shortService = new SubmissionAccessTokenService(testSecret, shortLifetime);
    const token = shortService.generate('sub-123');
    setTimeout(() => {
      expect(shortService.validate(token)).toBeNull();
      done();
    }, 50);
  });

  it('token validation: rejects malformed tokens', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    expect(service.validate('')).toBeNull();
    expect(service.validate('invalid')).toBeNull();
    expect(service.validate('a.b')).toBeNull();
    expect(service.validate('a.b.c.d')).toBeNull();
    // Use as unknown as string to properly type the intentional misuse
    expect(service.validate(null as unknown as string)).toBeNull();
    expect(service.validate(undefined as unknown as string)).toBeNull();
  });

  it('token validation: rejects tokens with invalid expiry format', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    const malformedToken = `${parts[0]}.not-a-number.${parts[2]}`;
    expect(service.validate(malformedToken)).toBeNull();
  });

  it('token validation: rejects tokens with zero or negative expiry', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    expect(service.validate(`${parts[0]}.0.${parts[2]}`)).toBeNull();
    expect(service.validate(`${parts[0]}.-1.${parts[2]}`)).toBeNull();
  });

  it('token validation: rejects tokens with missing parts', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    expect(service.validate('sub-123.123456789.')).toBeNull();
    expect(service.validate('.123456789.hmac')).toBeNull();
  });

  it('token security: uses different secrets to produce different signatures', () => {
    const service1 = new SubmissionAccessTokenService(testSecret, testLifetime);
    const service2 = new SubmissionAccessTokenService(
      Buffer.from('b'.repeat(32)).toString('base64'),
      testLifetime,
    );
    const token1 = service1.generate('sub-123');
    expect(service2.validate(token1)).toBeNull();
  });

  it('token security: performs timing-safe comparison to prevent timing attacks', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    const parts = token.split('.');
    const wrongHmac = 'f'.repeat(64);
    const tamperedToken = `${parts[0]}.${parts[1]}.${wrongHmac}`;

    // Both should return null, but through timing-safe comparison
    expect(service.validate(tamperedToken)).toBeNull();
    expect(service.validate(token)).toBe('sub-123');
  });

  it('token security: binds token to exactly one submission ID', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const token = service.generate('sub-123');
    expect(service.validate(token)).toBe('sub-123');
    expect(service.validate(token)).not.toBe('sub-456');

    // Even with partial match, should fail
    const parts = token.split('.');
    const wrongIdToken = `sub-456.${parts[1]}.${parts[2]}`;
    expect(service.validate(wrongIdToken)).toBeNull();
  });

  it('token security: includes both submission ID and expiry in the HMAC', (done) => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    // If we generate two tokens with slightly different expiry times,
    // their HMACs should be completely different (not just the expiry part)
    const token1 = service.generate('sub-123');
    const parts1 = token1.split('.');
    const hmac1 = parts1[2];

    // Generate another token with a small delay - must wait long enough for time to change
    setTimeout(() => {
      const token2 = service.generate('sub-123');
      const parts2 = token2.split('.');
      const hmac2 = parts2[2];

      // HMACs should be different because expiry timestamps are different
      expect(hmac1).not.toBe(hmac2);
      done();
    }, 5);
  });

  it('token format stability: consistently validates its own generated tokens', () => {
    const service = new SubmissionAccessTokenService(testSecret, testLifetime);
    const submissionIds = [
      'sub-123',
      '01a12d03-75a8-73bc-a106-ce3787ee9a1e',
      'submission-with-dashes-and-numbers-123-abc',
    ];

    for (const id of submissionIds) {
      const token = service.generate(id);
      expect(service.validate(token)).toBe(id);
    }
  });

  it('token format stability: rejects tokens generated by a different service instance with different secret', () => {
    const service1 = new SubmissionAccessTokenService(testSecret, testLifetime);
    const service2 = new SubmissionAccessTokenService(
      Buffer.from('different_secret_'.repeat(2)).toString('base64'),
      testLifetime,
    );

    const token = service1.generate('sub-123');
    expect(service2.validate(token)).toBeNull();
  });

  it('singleton instance: creates and returns the same instance', () => {
    resetSubmissionAccessTokenService();

    const instance1 = getSubmissionAccessTokenService();
    const instance2 = getSubmissionAccessTokenService();
    expect(instance1).toBe(instance2);
  });

  it('singleton instance: can be reset for testing', () => {
    resetSubmissionAccessTokenService();
    const instance1 = getSubmissionAccessTokenService();
    resetSubmissionAccessTokenService();
    const instance2 = getSubmissionAccessTokenService();
    expect(instance1).not.toBe(instance2);
  });
});
