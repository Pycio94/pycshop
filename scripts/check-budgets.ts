import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ASSETS_DIR = path.resolve('.cloudflare/output/v1/workers/default/assets');

const BUDGETS = {
  homeJsGzipBytes: 70 * 1024,
  homeCssGzipBytes: 25 * 1024,
  stageJsGzipBytes: 4 * 1024,
  galleryJsGzipBytes: 10 * 1024,
  fontsRawBytes: 60 * 1024,
  fontsMaxFiles: 2,
  mobileHeroBytes: 150 * 1024,
  initialTransferBytes: 500 * 1024,
} as const;

function gzipSize(buffer: Buffer): number {
  return zlib.gzipSync(buffer).byteLength;
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function checkRow(label: string, actual: number, limit: number, unit: 'kb' | 'count' = 'kb') {
  const pass = actual <= limit;
  const pct = limit > 0 ? Math.round((actual / limit) * 100) : 0;
  const actualLabel = unit === 'kb' ? formatKb(actual) : String(actual);
  const limitLabel = unit === 'kb' ? formatKb(limit) : String(limit);
  console.log(
    `${pass ? 'PASS' : 'FAIL'} ${label.padEnd(34)} ${actualLabel.padStart(10)} / <= ${limitLabel.padEnd(10)} (${pct}%)`,
  );
  return pass;
}

function main() {
  const indexPath = path.join(ASSETS_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing built assets at ${indexPath}. Run "pnpm build" first.`);
  }

  const htmlBuffer = fs.readFileSync(indexPath);
  const html = htmlBuffer.toString('utf8');
  const htmlGzip = gzipSize(htmlBuffer);

  const visitedJs = new Set<string>();
  let homeJsGzip = 0;

  function addJs(urlPath: string) {
    const clean = urlPath.replace(/^\//, '');
    const filePath = path.join(ASSETS_DIR, clean);
    if (visitedJs.has(filePath) || !fs.existsSync(filePath)) return;
    visitedJs.add(filePath);
    const buf = fs.readFileSync(filePath);
    homeJsGzip += gzipSize(buf);
    const src = buf.toString('utf8');
    for (const match of src.matchAll(/import\s*(?:[^'"]*from\s*)?['"](\.\/[^'"]+\.js)['"]/g)) {
      addJs(path.posix.join(path.posix.dirname(urlPath), match[1]));
    }
    for (const match of src.matchAll(/export\{[^}]*\}from['"](\.\/[^'"]+\.js)['"]/g)) {
      addJs(path.posix.join(path.posix.dirname(urlPath), match[1]));
    }
  }

  for (const match of html.matchAll(
    /(?:src|component-url|renderer-url)=['"](\/_astro\/[^'"]+\.js)['"]/g,
  )) {
    addJs(match[1]);
  }

  const visitedCss = new Set<string>();
  let homeCssGzip = 0;
  for (const match of html.matchAll(/href=['"](\/_astro\/[^'"]+\.css)['"]/g)) {
    const filePath = path.join(ASSETS_DIR, match[1].replace(/^\//, ''));
    if (visitedCss.has(filePath) || !fs.existsSync(filePath)) continue;
    visitedCss.add(filePath);
    homeCssGzip += gzipSize(fs.readFileSync(filePath));
  }

  const astroDir = path.join(ASSETS_DIR, '_astro');
  const astroJsFiles = fs.existsSync(astroDir)
    ? fs.readdirSync(astroDir).filter((name) => name.endsWith('.js'))
    : [];

  const stageFile = astroJsFiles.find((name) => /(?:product-stage|stage)/i.test(name));
  const stageJsGzip = stageFile ? gzipSize(fs.readFileSync(path.join(astroDir, stageFile))) : 0;

  const galleryFile = astroJsFiles.find((name) => /galleryviewer/i.test(name));
  const galleryJsGzip = galleryFile
    ? gzipSize(fs.readFileSync(path.join(astroDir, galleryFile)))
    : 0;
  const galleryEagerLoaded = galleryFile ? visitedJs.has(path.join(astroDir, galleryFile)) : false;

  const fontsDir = path.join(ASSETS_DIR, 'fonts');
  const fontFiles = fs.existsSync(fontsDir)
    ? fs.readdirSync(fontsDir).filter((name) => name.endsWith('.woff2'))
    : [];
  const fontsRawBytes = fontFiles.reduce(
    (sum, name) => sum + fs.statSync(path.join(fontsDir, name)).size,
    0,
  );

  const heroPreloadMatch = html.match(
    /<link[^>]*rel=['"]preload['"][^>]*as=['"]image['"][^>]*href=['"]([^'"]+)['"]/i,
  );
  let heroBytes = 0;
  let heroNote = 'remote Sanity CDN (enforced by Sanity CDN widths)';
  if (heroPreloadMatch?.[1]?.startsWith('/')) {
    const heroPath = path.join(ASSETS_DIR, heroPreloadMatch[1].replace(/^\//, ''));
    if (fs.existsSync(heroPath)) {
      heroBytes = fs.statSync(heroPath).size;
      heroNote = heroPreloadMatch[1];
    }
  }

  const initialTransfer = htmlGzip + homeCssGzip + homeJsGzip + fontsRawBytes + heroBytes;

  console.log('=== pycshop Performance & Bundle Budgets (SPEC.md §§2.4 & 2.6) ===');
  const results = [
    checkRow('Home transitive JS (gzip)', homeJsGzip, BUDGETS.homeJsGzipBytes),
    checkRow('Home CSS (gzip)', homeCssGzip, BUDGETS.homeCssGzipBytes),
    checkRow(`ProductStage (${stageFile ?? 'none'}) gz`, stageJsGzip, BUDGETS.stageJsGzipBytes),
    checkRow(
      `GalleryViewer (${galleryFile ?? 'none'}) gz`,
      galleryJsGzip,
      BUDGETS.galleryJsGzipBytes,
    ),
    checkRow('Font files count', fontFiles.length, BUDGETS.fontsMaxFiles, 'count'),
    checkRow('Fonts total raw size', fontsRawBytes, BUDGETS.fontsRawBytes),
    checkRow(`Hero image (${heroNote})`, heroBytes, BUDGETS.mobileHeroBytes),
    checkRow('Initial Home transfer (est.)', initialTransfer, BUDGETS.initialTransferBytes),
  ];

  if (galleryEagerLoaded) {
    console.log('FAIL GalleryViewer must be lazy-loaded on demand (not in index.html initial JS).');
    results.push(false);
  } else {
    console.log('PASS GalleryViewer lazy-loaded (absent from index.html initial JS).');
  }

  if (results.some((ok) => !ok)) {
    console.error('\nOne or more performance budgets FAILED.');
    process.exit(1);
  }
  console.log('\nAll performance & bundle budgets PASSED.');
}

main();
