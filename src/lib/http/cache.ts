interface DefaultCacheStorage {
  default?: Cache;
}

function getDefaultCache(): Cache | null {
  try {
    if (typeof caches === 'undefined') return null;
    const storage = caches as unknown as DefaultCacheStorage;
    return storage.default ?? null;
  } catch {
    return null;
  }
}

/**
 * Wraps a public GET endpoint with short Cloudflare Cache API caching (`s-maxage`).
 * Gracefully bypasses when Cache API is unavailable or when `ttlSec <= 0`.
 */
export async function withEdgeCache(
  request: Request,
  ttlSec: number,
  producer: () => Promise<{ body: unknown; status?: number; cacheTtlSec?: number }>,
): Promise<Response> {
  const cache = request.method === 'GET' && ttlSec > 0 ? getDefaultCache() : null;
  const cacheKey = new Request(request.url, { method: 'GET' });

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set('X-Cache', 'HIT');
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch {
      // Cache read failure must never break API responses.
    }
  }

  const produced = await producer();
  const effectiveTtl = produced.cacheTtlSec ?? ttlSec;
  const cacheControl =
    effectiveTtl > 0 ? `public, max-age=0, s-maxage=${effectiveTtl}` : 'no-store';

  const response = new Response(JSON.stringify(produced.body), {
    status: produced.status ?? 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'X-Cache': 'MISS',
    },
  });

  if (cache && effectiveTtl > 0 && response.status === 200) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch {
      // Cache write failure is non-fatal (e.g. workers.dev preview or local Miniflare).
    }
  }

  return response;
}
