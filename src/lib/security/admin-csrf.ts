import { hmacSha256Hex } from './hmac';

export const ADMIN_CSRF_TTL_MS = 2 * 60 * 60 * 1000;

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a stateless HMAC CSRF token bound to the authenticated admin email and issue time.
 */
export async function createAdminCsrfToken(
  secret: string,
  email: string,
  nowMs = Date.now(),
): Promise<string> {
  const issuedAt = Math.floor(nowMs);
  const mac = await hmacSha256Hex(secret, `admin-csrf:${email.trim().toLowerCase()}:${issuedAt}`);
  return `${issuedAt}.${mac}`;
}

/**
 * Verifies a stateless admin CSRF token in constant time and enforces the 2-hour TTL.
 */
export async function verifyAdminCsrfToken(
  secret: string,
  email: string,
  token: string | null | undefined,
  nowMs = Date.now(),
): Promise<boolean> {
  const trimmed = token?.trim();
  if (!trimmed) return false;

  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return false;

  const issuedRaw = trimmed.slice(0, dotIdx);
  const providedMac = trimmed.slice(dotIdx + 1);
  if (!/^\d+$/.test(issuedRaw) || providedMac.length !== 64) {
    return false;
  }

  const issuedAt = Number(issuedRaw);
  const ageMs = nowMs - issuedAt;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > ADMIN_CSRF_TTL_MS) {
    return false;
  }

  const expectedMac = await hmacSha256Hex(
    secret,
    `admin-csrf:${email.trim().toLowerCase()}:${issuedAt}`,
  );
  return constantTimeEqual(providedMac, expectedMac);
}
