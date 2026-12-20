import { ApiError } from '../http/error-format';

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const CLOCK_SKEW_SEC = 60;

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  kty?: string;
  use?: string;
}

interface JwksResponse {
  keys?: JwkKey[];
}

interface CachedJwks {
  keys: JwkKey[];
  fetchedAtMs: number;
}

const jwksCache = new Map<string, CachedJwks>();

export function clearJwksCache(): void {
  jwksCache.clear();
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment<T>(segment: string): T {
  const bytes = base64UrlToBytes(segment);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

function unauthorized(): ApiError {
  return new ApiError('UNAUTHORIZED', 'Brak uprawnień administratora.', 403);
}

async function fetchJwksKeys(
  teamDomain: string,
  fetchImpl: typeof fetch,
  forceRefresh: boolean,
  nowMs: number,
): Promise<JwkKey[]> {
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && nowMs - cached.fetchedAtMs < JWKS_CACHE_TTL_MS) {
    return cached.keys;
  }

  const certsUrl = `${teamDomain}/cdn-cgi/access/certs`;
  const response = await fetchImpl(certsUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw unauthorized();
  }

  const body = (await response.json()) as JwksResponse;
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(teamDomain, { keys, fetchedAtMs: nowMs });
  return keys;
}

export interface VerifiedAccessClaims {
  email: string;
  sub: string;
  exp: number;
}

/**
 * Pure Web Crypto RS256 verifier for Cloudflare Access `Cf-Access-Jwt-Assertion` JWTs (SPEC.md §5.3).
 * Fails closed (`403 UNAUTHORIZED`) on missing, malformed, expired, wrong-aud/iss, invalid signature,
 * or non-allowlisted email. Zero external dependencies.
 */
export async function verifyAccessJwt(options: {
  token: string | null | undefined;
  teamDomain: string;
  aud: string;
  allowedEmails: ReadonlySet<string>;
  nowSec?: number;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedAccessClaims> {
  const rawToken = options.token?.trim();
  const teamDomain = options.teamDomain.trim().replace(/\/+$/, '');
  const aud = options.aud.trim();

  if (!rawToken || !teamDomain || !aud || options.allowedEmails.size === 0) {
    throw unauthorized();
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw unauthorized();
  }

  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    iss?: unknown;
    aud?: unknown;
    exp?: unknown;
    nbf?: unknown;
    email?: unknown;
    sub?: unknown;
  };

  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch {
    throw unauthorized();
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw unauthorized();
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const nowMs = nowSec * 1000;

  if (typeof payload.iss !== 'string' || payload.iss.replace(/\/+$/, '') !== teamDomain) {
    throw unauthorized();
  }

  const audMatch = Array.isArray(payload.aud) ? payload.aud.includes(aud) : payload.aud === aud;
  if (!audMatch) {
    throw unauthorized();
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw unauthorized();
  }

  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + CLOCK_SKEW_SEC) {
    throw unauthorized();
  }

  if (typeof payload.email !== 'string') {
    throw unauthorized();
  }
  const email = payload.email.trim().toLowerCase();
  if (!email || !options.allowedEmails.has(email)) {
    throw unauthorized();
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let keys: JwkKey[];
  try {
    keys = await fetchJwksKeys(teamDomain, fetchImpl, false, nowMs);
  } catch {
    throw unauthorized();
  }

  let jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) {
    // Key rotation: refresh JWKS once if unknown kid encountered.
    try {
      keys = await fetchJwksKeys(teamDomain, fetchImpl, true, nowMs);
    } catch {
      throw unauthorized();
    }
    jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  }

  if (!jwk) {
    throw unauthorized();
  }

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToBytes(parts[2]);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      signature,
      signingInput,
    );
    if (!valid) {
      throw unauthorized();
    }
  } catch {
    throw unauthorized();
  }

  return {
    email,
    sub: typeof payload.sub === 'string' ? payload.sub : email,
    exp: payload.exp,
  };
}
