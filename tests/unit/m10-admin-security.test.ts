import { describe, expect, it, vi } from 'vitest';
import { detectSuspiciousOrderFlags, escapeCsvCell } from '../../src/lib/domain/admin';
import { clearJwksCache, verifyAccessJwt } from '../../src/lib/security/access-jwt';
import { authenticateAdminRequest } from '../../src/lib/security/admin-auth';
import {
  ADMIN_CSRF_TTL_MS,
  createAdminCsrfToken,
  verifyAdminCsrfToken,
} from '../../src/lib/security/admin-csrf';

const TEAM_DOMAIN = 'https://pycshop.cloudflareaccess.com';
const AUD = 'test-access-aud-tag';
const OWNER_EMAIL = 'owner@pycshop.pl';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function encodeJson(obj: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

async function generateRsaPair(kid: string) {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = kid;
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  return { privateKey: pair.privateKey, publicJwk };
}

async function signJwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`;
}

describe('Cloudflare Access RS256 JWT verifier (Web Crypto)', () => {
  const nowSec = Math.floor(Date.parse('2026-12-20T18:00:00Z') / 1000);
  const allowedEmails = new Set([OWNER_EMAIL]);

  it('verifies valid JWT, caches JWKS, refreshes on kid rotation, and rejects bad claims/signatures', async () => {
    clearJwksCache();
    const k1 = await generateRsaPair('kid-1');
    const k2 = await generateRsaPair('kid-2');

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ keys: [k1.publicJwk] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ keys: [k1.publicJwk, k2.publicJwk] }), { status: 200 }),
      );

    const validToken = await signJwt(
      k1.privateKey,
      { alg: 'RS256', kid: 'kid-1', typ: 'JWT' },
      {
        iss: TEAM_DOMAIN,
        aud: [AUD],
        exp: nowSec + 3600,
        email: OWNER_EMAIL.toUpperCase(),
        sub: 'sub-1',
      },
    );

    const claims = await verifyAccessJwt({
      token: validToken,
      teamDomain: TEAM_DOMAIN,
      aud: AUD,
      allowedEmails,
      nowSec,
      fetchImpl: fetchMock,
    });
    expect(claims.email).toBe(OWNER_EMAIL);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call uses cached JWKS
    await verifyAccessJwt({
      token: validToken,
      teamDomain: TEAM_DOMAIN,
      aud: AUD,
      allowedEmails,
      nowSec,
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Unknown kid triggers one JWKS refresh
    const rotatedToken = await signJwt(
      k2.privateKey,
      { alg: 'RS256', kid: 'kid-2', typ: 'JWT' },
      { iss: TEAM_DOMAIN, aud: AUD, exp: nowSec + 3600, email: OWNER_EMAIL, sub: 'sub-1' },
    );
    const rotated = await verifyAccessJwt({
      token: rotatedToken,
      teamDomain: TEAM_DOMAIN,
      aud: AUD,
      allowedEmails,
      nowSec,
      fetchImpl: fetchMock,
    });
    expect(rotated.email).toBe(OWNER_EMAIL);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Missing, malformed, wrong alg, expired, wrong aud, wrong iss, non-allowlisted email, bad sig
    const badCases: Array<string | null> = [
      null,
      'not-a-jwt',
      await signJwt(
        k1.privateKey,
        { alg: 'HS256', kid: 'kid-1' },
        { iss: TEAM_DOMAIN, aud: AUD, exp: nowSec + 3600, email: OWNER_EMAIL },
      ),
      await signJwt(
        k1.privateKey,
        { alg: 'RS256', kid: 'kid-1' },
        { iss: TEAM_DOMAIN, aud: AUD, exp: nowSec - 10, email: OWNER_EMAIL },
      ),
      await signJwt(
        k1.privateKey,
        { alg: 'RS256', kid: 'kid-1' },
        { iss: TEAM_DOMAIN, aud: 'wrong-aud', exp: nowSec + 3600, email: OWNER_EMAIL },
      ),
      await signJwt(
        k1.privateKey,
        { alg: 'RS256', kid: 'kid-1' },
        {
          iss: 'https://evil.cloudflareaccess.com',
          aud: AUD,
          exp: nowSec + 3600,
          email: OWNER_EMAIL,
        },
      ),
      await signJwt(
        k1.privateKey,
        { alg: 'RS256', kid: 'kid-1' },
        { iss: TEAM_DOMAIN, aud: AUD, exp: nowSec + 3600, email: 'attacker@example.com' },
      ),
      `${validToken.slice(0, -4)}AAAA`,
    ];

    for (const token of badCases) {
      await expect(
        verifyAccessJwt({
          token,
          teamDomain: TEAM_DOMAIN,
          aud: AUD,
          allowedEmails,
          nowSec,
          fetchImpl: fetchMock,
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED', status: 403 });
    }
  });
});

describe('authenticateAdminRequest fail-closed rules', () => {
  it('never allows ADMIN_DEV_EMAIL in staging or production, and requires opt-in locally', async () => {
    const req = new Request('https://pycshop-staging.krepiec15.workers.dev/admin');

    await expect(
      authenticateAdminRequest(req, {
        ENVIRONMENT: 'staging',
        ADMIN_DEV_EMAIL: OWNER_EMAIL,
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      authenticateAdminRequest(req, {
        ENVIRONMENT: 'production',
        ADMIN_DEV_EMAIL: OWNER_EMAIL,
      }),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      authenticateAdminRequest(req, {
        ENVIRONMENT: 'local',
      }),
    ).rejects.toMatchObject({ status: 403 });

    const devAuth = await authenticateAdminRequest(req, {
      ENVIRONMENT: 'local',
      ADMIN_DEV_EMAIL: OWNER_EMAIL,
    });
    expect(devAuth.email).toBe(OWNER_EMAIL);
    expect(devAuth.isDevBypass).toBe(true);
  });
});

describe('stateless admin CSRF tokens', () => {
  it('validates issued token and rejects tampering, wrong email, and expiry', async () => {
    const now = Date.parse('2026-12-20T18:00:00Z');
    const token = await createAdminCsrfToken('csrf-secret', OWNER_EMAIL, now);

    expect(await verifyAdminCsrfToken('csrf-secret', OWNER_EMAIL, token, now + 1000)).toBe(true);
    expect(await verifyAdminCsrfToken('csrf-secret', 'other@pycshop.pl', token, now + 1000)).toBe(
      false,
    );
    expect(
      await verifyAdminCsrfToken('csrf-secret', OWNER_EMAIL, `${token.slice(0, -1)}0`, now + 1000),
    ).toBe(false);
    expect(
      await verifyAdminCsrfToken('csrf-secret', OWNER_EMAIL, token, now + ADMIN_CSRF_TTL_MS + 1000),
    ).toBe(false);
  });
});

describe('admin helpers (suspicious flags & CSV formula protection)', () => {
  it('flags disposable emails, repeated phones (3+), and repeated shipping destinations (3+)', () => {
    const orders = [
      { email: 'a@mailinator.com', phone: '501 000 000', shippingData: '{"lockerCode":"WAW01A"}' },
      { email: 'b@example.pl', phone: '501-000-000', shippingData: '{"lockerCode":"WAW01A"}' },
      { email: 'c@example.pl', phone: '501000000', shippingData: '{"lockerCode":"WAW01A"}' },
    ];
    expect(detectSuspiciousOrderFlags(orders[0], orders)).toEqual([
      'disposable_email',
      'repeated_phone',
      'repeated_shipping',
    ]);
    expect(detectSuspiciousOrderFlags(orders[1], orders)).toEqual([
      'repeated_phone',
      'repeated_shipping',
    ]);
  });

  it('neutralizes CSV spreadsheet formula injection', () => {
    expect(escapeCsvCell('=CMD()')).toBe(`'=CMD()`);
    expect(escapeCsvCell('+123')).toBe(`'+123`);
    expect(escapeCsvCell('-123')).toBe(`'-123`);
    expect(escapeCsvCell('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(escapeCsvCell('normal, "value"')).toBe(`"normal, ""value"""`);
  });
});
