import { ApiError } from '../http/error-format';

export interface WorkersRateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface MemoryBucket {
  count: number;
  resetAtMs: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();

/**
 * Isolate-local fixed-window fallback used in local dev/tests when Cloudflare Rate Limiting bindings are absent.
 */
export function checkMemoryRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now(),
): { success: boolean; retryAfterSec: number } {
  const existing = memoryBuckets.get(key);
  if (!existing || nowMs >= existing.resetAtMs) {
    memoryBuckets.set(key, { count: 1, resetAtMs: nowMs + windowMs });
    return { success: true, retryAfterSec: 0 };
  }

  if (existing.count >= limit) {
    return {
      success: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
    };
  }

  existing.count += 1;
  return { success: true, retryAfterSec: 0 };
}

export function resetMemoryRateLimits(): void {
  memoryBuckets.clear();
}

/**
 * Enforces SPEC.md §5.4 reservation rate limits without writing hot rows to D1:
 * 6/min per IP hash and 4/min per session hash.
 */
export async function enforceReservationRateLimits(input: {
  ipHash: string;
  sessionHash: string;
  nowMs?: number;
  ipBinding?: WorkersRateLimitBinding;
  sessionBinding?: WorkersRateLimitBinding;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = 60_000;

  if (input.ipBinding) {
    const res = await input.ipBinding.limit({ key: `reserve:ip:${input.ipHash}` });
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Za dużo prób rezerwacji. Odczekaj chwilę.', 429);
    }
  } else {
    const res = checkMemoryRateLimit(`reserve:ip:${input.ipHash}`, 6, windowMs, nowMs);
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Za dużo prób rezerwacji. Odczekaj chwilę.', 429, {
        retryAfterSec: res.retryAfterSec,
      });
    }
  }

  if (input.sessionBinding) {
    const res = await input.sessionBinding.limit({ key: `reserve:sid:${input.sessionHash}` });
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Za dużo prób rezerwacji w tej sesji.', 429);
    }
  } else {
    const res = checkMemoryRateLimit(`reserve:sid:${input.sessionHash}`, 4, windowMs, nowMs);
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Za dużo prób rezerwacji w tej sesji.', 429, {
        retryAfterSec: res.retryAfterSec,
      });
    }
  }
}

/**
 * Enforces SPEC.md §5.4 waitlist signup limit: 5 requests per hour per IP hash.
 */
export async function enforceWaitlistRateLimit(input: {
  ipHash: string;
  nowMs?: number;
  ipBinding?: WorkersRateLimitBinding;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = 3_600_000;

  if (input.ipBinding) {
    const res = await input.ipBinding.limit({ key: `waitlist:ip:${input.ipHash}` });
    if (!res.success) {
      throw new ApiError(
        'RATE_LIMITED',
        'Zbyt wiele prób zapisu. Spróbuj ponownie za godzinę.',
        429,
      );
    }
    return;
  }

  const res = checkMemoryRateLimit(`waitlist:ip:${input.ipHash}`, 5, windowMs, nowMs);
  if (!res.success) {
    throw new ApiError(
      'RATE_LIMITED',
      'Zbyt wiele prób zapisu. Spróbuj ponownie za godzinę.',
      429,
      {
        retryAfterSec: res.retryAfterSec,
      },
    );
  }
}

/**
 * Enforces SPEC.md §5.4 order status page limit: 30 requests per minute per IP hash.
 */
export async function enforceOrderStatusRateLimit(input: {
  ipHash: string;
  nowMs?: number;
  ipBinding?: WorkersRateLimitBinding;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = 60_000;

  if (input.ipBinding) {
    const res = await input.ipBinding.limit({ key: `order_status:ip:${input.ipHash}` });
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Zbyt wiele żądań. Odczekaj chwilę.', 429);
    }
    return;
  }

  const res = checkMemoryRateLimit(`order_status:ip:${input.ipHash}`, 30, windowMs, nowMs);
  if (!res.success) {
    throw new ApiError('RATE_LIMITED', 'Zbyt wiele żądań. Odczekaj chwilę.', 429, {
      retryAfterSec: res.retryAfterSec,
    });
  }
}

/**
 * Enforces SPEC.md §3.6 public health-check limit: 60 requests per minute per IP hash.
 */
export async function enforceHealthRateLimit(input: {
  ipHash: string;
  nowMs?: number;
  ipBinding?: WorkersRateLimitBinding;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = 60_000;

  if (input.ipBinding) {
    const res = await input.ipBinding.limit({ key: `health:ip:${input.ipHash}` });
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Zbyt wiele żądań. Odczekaj chwilę.', 429);
    }
    return;
  }

  const res = checkMemoryRateLimit(`health:ip:${input.ipHash}`, 60, windowMs, nowMs);
  if (!res.success) {
    throw new ApiError('RATE_LIMITED', 'Zbyt wiele żądań. Odczekaj chwilę.', 429, {
      retryAfterSec: res.retryAfterSec,
    });
  }
}

/**
 * Enforces direct-order inquiry limit: 5 requests per hour per IP hash.
 */
export async function enforceInquiryRateLimit(input: {
  ipHash: string;
  nowMs?: number;
  ipBinding?: WorkersRateLimitBinding;
}): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  const windowMs = 3_600_000;

  if (input.ipBinding) {
    const res = await input.ipBinding.limit({ key: `inquiry:ip:${input.ipHash}` });
    if (!res.success) {
      throw new ApiError('RATE_LIMITED', 'Zbyt wiele zapytań. Spróbuj ponownie za godzinę.', 429);
    }
    return;
  }

  const res = checkMemoryRateLimit(`inquiry:ip:${input.ipHash}`, 5, windowMs, nowMs);
  if (!res.success) {
    throw new ApiError('RATE_LIMITED', 'Zbyt wiele zapytań. Spróbuj ponownie za godzinę.', 429, {
      retryAfterSec: res.retryAfterSec,
    });
  }
}
