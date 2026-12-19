const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * Computes an unkeyed SHA-256 hex digest using Web Crypto.
 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(digest);
}

/**
 * Computes an HMAC-SHA-256 hex digest using Web Crypto.
 */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(sig);
}

/**
 * Generates a cryptographically secure base64url random token (default 128-bit).
 */
export function generateRandomToken(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/**
 * Computes a daily-salted HMAC hash for an IP address (UTC `YYYY-MM-DD`).
 */
export async function hashIpDaily(secret: string, ip: string, nowMs = Date.now()): Promise<string> {
  const daySalt = new Date(nowMs).toISOString().slice(0, 10);
  const normalizedIp = ip.trim().toLowerCase() || 'unknown';
  return hmacSha256Hex(secret, `${daySalt}:${normalizedIp}`);
}
