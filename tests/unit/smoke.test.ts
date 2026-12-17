import { describe, expect, it } from 'vitest';
import { pl } from '../../src/i18n/pl';
import { parseServerEnv } from '../../src/lib/security/env';

describe('M0 smoke: server env & Polish dictionary', () => {
  it('parses valid ENVIRONMENT values and defaults to local', () => {
    expect(parseServerEnv({}).ENVIRONMENT).toBe('local');
    expect(parseServerEnv({ ENVIRONMENT: 'staging' }).ENVIRONMENT).toBe('staging');
    expect(parseServerEnv({ ENVIRONMENT: 'production' }).ENVIRONMENT).toBe('production');
  });

  it('rejects secret-like PUBLIC_ environment keys', () => {
    expect(() =>
      parseServerEnv({
        ENVIRONMENT: 'local',
        PUBLIC_STRIPE_SECRET_KEY: 'sk_test_123',
      }),
    ).toThrow(/PUBLIC_/);
  });

  it('exposes Polish copy in src/i18n/pl.ts', () => {
    expect(pl.siteName).toBe('pycshop');
    expect(pl.placeholderHeading.length).toBeGreaterThan(0);
  });
});
