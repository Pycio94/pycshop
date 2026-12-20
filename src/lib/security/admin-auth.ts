import { ApiError } from '../http/error-format';
import { verifyAccessJwt } from './access-jwt';
import { parseServerEnv, resolveAdminConfig, type ServerEnv } from './env';

export interface AdminContext {
  email: string;
  csrfSecret: string;
  serverEnv: ServerEnv;
  isDevBypass: boolean;
  githubDispatchToken?: string;
  githubRepo: string;
}

/**
 * Applies mandatory no-store, noindex, no-referrer, and frame-deny headers to all admin responses.
 */
export function applyAdminHeaders(headers: Headers): void {
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
}

/**
 * Fail-closed admin authentication guard (SPEC.md §5.3).
 * In `staging` and `production`, always validates `Cf-Access-Jwt-Assertion` via JWKS.
 * In `local`, fails closed unless `ADMIN_DEV_EMAIL` is explicitly configured and `ACCESS_TEAM_DOMAIN` is unset.
 */
export async function authenticateAdminRequest(
  request: Request,
  rawEnv: Record<string, unknown>,
  options: { fetchImpl?: typeof fetch; nowSec?: number } = {},
): Promise<AdminContext> {
  let serverEnv: ServerEnv;
  let adminCfg: ReturnType<typeof resolveAdminConfig>;
  try {
    serverEnv = parseServerEnv(rawEnv);
    adminCfg = resolveAdminConfig(serverEnv);
  } catch {
    throw new ApiError('UNAUTHORIZED', 'Brak uprawnień administratora.', 403);
  }

  // Explicit opt-in local dev bypass (NEVER allowed in staging or production).
  if (
    adminCfg.environment === 'local' &&
    !adminCfg.accessTeamDomain &&
    adminCfg.adminDevEmail &&
    (adminCfg.adminEmails.size === 0 || adminCfg.adminEmails.has(adminCfg.adminDevEmail))
  ) {
    return {
      email: adminCfg.adminDevEmail,
      csrfSecret: adminCfg.csrfSecret,
      serverEnv,
      isDevBypass: true,
      githubDispatchToken: adminCfg.githubDispatchToken,
      githubRepo: adminCfg.githubRepo,
    };
  }

  if (!adminCfg.accessTeamDomain || !adminCfg.accessAud || adminCfg.adminEmails.size === 0) {
    throw new ApiError('UNAUTHORIZED', 'Brak uprawnień administratora.', 403);
  }

  const jwt = request.headers.get('cf-access-jwt-assertion');
  const claims = await verifyAccessJwt({
    token: jwt,
    teamDomain: adminCfg.accessTeamDomain,
    aud: adminCfg.accessAud,
    allowedEmails: adminCfg.adminEmails,
    nowSec: options.nowSec,
    fetchImpl: options.fetchImpl,
  });

  return {
    email: claims.email,
    csrfSecret: adminCfg.csrfSecret,
    serverEnv,
    isDevBypass: false,
    githubDispatchToken: adminCfg.githubDispatchToken,
    githubRepo: adminCfg.githubRepo,
  };
}

/**
 * Page-level wrapper returning either an authenticated `AdminContext` or a fail-closed `403` HTML response.
 */
export async function requireAdminPage(
  request: Request,
  rawEnv: Record<string, unknown>,
): Promise<{ ok: true; admin: AdminContext } | { ok: false; response: Response }> {
  try {
    const admin = await authenticateAdminRequest(request, rawEnv);
    return { ok: true, admin };
  } catch {
    const headers = new Headers({
      'Content-Type': 'text/html; charset=utf-8',
    });
    applyAdminHeaders(headers);
    const html = `<!doctype html>
<html lang="pl">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><meta name="robots" content="noindex,nofollow" /><title>403 — Brak dostępu</title></head>
<body style="font-family:system-ui,sans-serif;background:#eceff7;color:#16182e;margin:0;padding:48px 16px;text-align:center;">
  <main style="max-width:440px;margin:0 auto;background:#f6f8fc;border:1px solid #d5dceb;border-radius:16px;padding:32px;">
    <h1 style="margin:0 0 12px;font-size:24px;">403 — Brak dostępu</h1>
    <p style="margin:0 0 20px;color:#48506c;">Panel administratora wymaga ważnej autoryzacji Cloudflare Access.</p>
    <a href="/" style="display:inline-block;background:#16182e;color:#f6f8fc;text-decoration:none;padding:10px 20px;border-radius:999px;font-weight:600;">Wróć na stronę główną</a>
  </main>
</body>
</html>`;
    return { ok: false, response: new Response(html, { status: 403, headers }) };
  }
}
