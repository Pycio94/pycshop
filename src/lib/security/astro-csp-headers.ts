import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import {
  buildCspDirectives,
  extractInlineCspHashes,
  formatCspHeader,
  HSTS_RAMP_HEADER,
} from './csp.ts';

async function collectHtmlFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectHtmlFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      results.push(fullPath);
    }
  }
  return results;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes SHA-256 hashes across all prerendered HTML files in `assetsDir` and writes
 * enforced `Content-Security-Policy` and `Strict-Transport-Security` lines into `_headers`.
 */
export async function injectStaticCspHeaders(
  assetsDir: string,
  options: { upgradeInsecureRequests?: boolean } = {},
): Promise<{ scriptHashes: string[]; styleHashes: string[]; headersPath: string }> {
  const htmlFiles = await collectHtmlFiles(assetsDir);
  const scriptSet = new Set<string>();
  const styleSet = new Set<string>();

  for (const file of htmlFiles) {
    const html = await fs.readFile(file, 'utf8');
    const hashes = await extractInlineCspHashes(html);
    for (const h of hashes.scriptHashes) scriptSet.add(h);
    for (const h of hashes.styleHashes) styleSet.add(h);
  }

  const scriptHashes = [...scriptSet].sort();
  const styleHashes = [...styleSet].sort();
  const cspHeader = formatCspHeader(
    buildCspDirectives({
      scriptHashes,
      styleHashes,
      upgradeInsecureRequests: options.upgradeInsecureRequests ?? false,
    }),
  );

  const headersPath = path.join(assetsDir, '_headers');
  const fallbackHeadersPath = path.resolve('public/_headers');
  const sourcePath = (await exists(headersPath)) ? headersPath : fallbackHeadersPath;
  const raw = await fs.readFile(sourcePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';

  const lines = raw.split(/\r?\n/);
  const rootIdx = lines.findIndex((line) => line.trim() === '/*');
  if (rootIdx === -1) {
    throw new Error(`Expected /* rule block in ${sourcePath}`);
  }

  let blockEnd = lines.length;
  for (let i = rootIdx + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') {
      blockEnd = i;
      break;
    }
  }

  const filteredBlock = lines
    .slice(rootIdx + 1, blockEnd)
    .filter(
      (line) =>
        !/^\s*(Content-Security-Policy|Content-Security-Policy-Report-Only|Strict-Transport-Security)\s*:/i.test(
          line,
        ),
    );

  const updated = [
    ...lines.slice(0, rootIdx + 1),
    ...filteredBlock,
    `  Strict-Transport-Security: ${HSTS_RAMP_HEADER}`,
    `  Content-Security-Policy: ${cspHeader}`,
    ...lines.slice(blockEnd),
  ].join(eol);

  await fs.writeFile(headersPath, updated, 'utf8');
  return { scriptHashes, styleHashes, headersPath };
}

/**
 * Astro build integration that injects SHA-256-hashed HTTP `Content-Security-Policy`
 * into the built Cloudflare Static Assets `_headers` file.
 */
export function cspHeadersIntegration(): AstroIntegration {
  return {
    name: 'pycshop-csp-headers',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const candidates = [
          path.resolve('.cloudflare/output/v1/workers/default/assets'),
          fileURLToPath(dir),
        ];
        const uniqueRoots = [...new Set(candidates.map((c) => path.resolve(c)))];
        const upgradeInsecureRequests = process.env.CSP_UPGRADE_INSECURE === '1';

        for (const root of uniqueRoots) {
          if (await exists(path.join(root, 'index.html'))) {
            const result = await injectStaticCspHeaders(root, { upgradeInsecureRequests });
            logger.info(
              `Injected enforced CSP (${result.scriptHashes.length} script, ${result.styleHashes.length} style hashes) into ${result.headersPath}`,
            );
          }
        }
      },
    },
  };
}
