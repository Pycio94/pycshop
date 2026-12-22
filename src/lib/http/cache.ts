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
        // Never leak Cloudflare zone Browser Cache TTL rewrites (e.g. `max-age=14400`) to clients.
        headers.set('Cache-Control', 'no-store');
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch {
      // Cache read failure must never break API responses.
    }
  }

  const produced = await producer();
  const effectiveTtl = produced.cacheTtlSec ?? ttlSec;
  const serialized = JSON.stringify(produced.body);
  const status = produced.status ?? 200;

  if (cache && effectiveTtl > 0 && status === 200) {
    try {
      const edgeResponse = new Response(serialized, {
        status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, s-maxage=${effectiveTtl}`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
      await cache.put(cacheKey, edgeResponse);
    } catch {
      // Cache write failure is non-fatal (e.g. workers.dev preview or local Miniflare).
    }
  }

  return new Response(serialized, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Cache': 'MISS',
    },
  });
}
