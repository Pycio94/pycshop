import { ApiError } from './error-format';
import { generateRandomToken, hmacSha256Hex } from '../security/hmac';

const HOST_COOKIE_NAME = '__Host-sid';
const LOCAL_COOKIE_NAME = 'pyc_sid';

export interface SessionInfo {
  sessionId: string;
  sessionHash: string;
  setCookieHeader?: string;
}

function getCookieName(request: Request, environment: string): { name: string; secure: boolean } {
  const isHttps = request.url.startsWith('https://');
  const secure = environment !== 'local' || isHttps;
  return {
    name: secure ? HOST_COOKIE_NAME : LOCAL_COOKIE_NAME,
    secure,
  };
}

function parseCookies(headerValue: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!headerValue) return map;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

/**
 * Reads an existing session cookie without creating one (used by GET/DELETE).
 */
export async function getSessionFromRequest(
  request: Request,
  secret: string,
  environment: string,
): Promise<SessionInfo | null> {
  const { name } = getCookieName(request, environment);
  const cookies = parseCookies(request.headers.get('cookie'));
  const sessionId = cookies.get(name);
  if (!sessionId || sessionId.length < 16 || sessionId.length > 128) {
    return null;
  }
  const sessionHash = await hmacSha256Hex(secret, `sid:${sessionId}`);
  return { sessionId, sessionHash };
}

/**
 * Returns the caller's session hash, minting a new HttpOnly SameSite=Lax cookie if absent.
 */
export async function getOrCreateSession(
  request: Request,
  secret: string,
  environment: string,
): Promise<SessionInfo> {
  const existing = await getSessionFromRequest(request, secret, environment);
  if (existing) {
    return existing;
  }

  const { name, secure } = getCookieName(request, environment);
  const sessionId = generateRandomToken(24);
  const sessionHash = await hmacSha256Hex(secret, `sid:${sessionId}`);
  const attrs = [
    `${name}=${sessionId}`,
    'HttpOnly',
    ...(secure ? ['Secure'] : []),
    'SameSite=Lax',
    'Path=/',
  ];

  return {
    sessionId,
    sessionHash,
    setCookieHeader: attrs.join('; '),
  };
}

/**
 * Extracts the client IP from Cloudflare headers with local fallback.
 */
export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  return '127.0.0.1';
}

/**
 * Rejects cross-site mutating API requests using Sec-Fetch-Site and Origin verification.
 */
export function assertSameOrigin(request: Request): void {
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    throw new ApiError('UNAUTHORIZED', 'Żądanie międzydomenowe zostało odrzucone.', 403);
  }

  const origin = request.headers.get('origin')?.trim();
  if (origin) {
    // Browsers send `Origin: null` on same-origin HTML form POSTs from `Referrer-Policy: no-referrer`
    // pages (such as `/admin/*`). Trust it only when Fetch Metadata confirms `same-origin`.
    if (origin.toLowerCase() === 'null') {
      if (secFetchSite === 'same-origin') {
        return;
      }
      throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy nagłówek Origin.', 403);
    }

    let originHost: string;
    let requestHost: string;
    try {
      originHost = new URL(origin).origin;
      requestHost = new URL(request.url).origin;
    } catch {
      throw new ApiError('UNAUTHORIZED', 'Nieprawidłowy nagłówek Origin.', 403);
    }

    if (originHost !== requestHost) {
      throw new ApiError('UNAUTHORIZED', 'Niezgodne źródło żądania (Origin).', 403);
    }
  }
}

/**
 * Enforces `application/json`, a strict byte-size ceiling (default 8 KB), and safe JSON parsing.
 */
export async function readJsonBodyLimited(request: Request, maxBytes = 8192): Promise<unknown> {
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Wymagany jest nagłówek Content-Type: application/json.',
      415,
    );
  }

  const rawText = await request.text();
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    throw new ApiError('VALIDATION_FAILED', 'Ciało żądania przekracza limit 8 KB.', 413);
  }

  if (rawText.trim().length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'Puste ciało żądania JSON.', 400);
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowy format JSON.', 400);
  }
}
