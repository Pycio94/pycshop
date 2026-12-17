import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

interface PairCheck {
  label: string;
  fg: string;
  bg: string;
  minRatio: number;
}

function parseCssHexTokens(cssText: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const regex = /(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g;
  for (const match of cssText.matchAll(regex)) {
    tokens[match[1]] = match[2].toLowerCase();
  }
  return tokens;
}

function channelLuminance(hexPair: string): number {
  const srgb = Number.parseInt(hexPair, 16) / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = channelLuminance(clean.slice(0, 2));
  const g = channelLuminance(clean.slice(2, 4));
  const b = channelLuminance(clean.slice(4, 6));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const tokensCss = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
const tokens = parseCssHexTokens(tokensCss);

const pairs: PairCheck[] = [
  { label: 'primary text on canvas', fg: '--text-primary', bg: '--bg-canvas', minRatio: 4.5 },
  { label: 'primary text on surface', fg: '--text-primary', bg: '--bg-surface', minRatio: 4.5 },
  { label: 'primary text on sunken', fg: '--text-primary', bg: '--bg-sunken', minRatio: 4.5 },
  { label: 'secondary text on canvas', fg: '--text-secondary', bg: '--bg-canvas', minRatio: 4.5 },
  { label: 'secondary text on surface', fg: '--text-secondary', bg: '--bg-surface', minRatio: 4.5 },
  { label: 'secondary text on sunken', fg: '--text-secondary', bg: '--bg-sunken', minRatio: 4.5 },
  { label: 'muted text on canvas', fg: '--text-muted', bg: '--bg-canvas', minRatio: 4.5 },
  { label: 'muted text on surface', fg: '--text-muted', bg: '--bg-surface', minRatio: 4.5 },
  { label: 'ink button text on ink', fg: '--text-on-ink', bg: '--bg-ink', minRatio: 4.5 },
  { label: 'accent link on canvas', fg: '--accent', bg: '--bg-canvas', minRatio: 4.5 },
  { label: 'accent link on surface', fg: '--accent', bg: '--bg-surface', minRatio: 4.5 },
  { label: 'accent badge text on soft', fg: '--accent', bg: '--accent-soft', minRatio: 4.5 },
  { label: 'on-accent text on accent', fg: '--text-on-accent', bg: '--accent', minRatio: 4.5 },
  { label: 'status ok text on bg', fg: '--status-ok-text', bg: '--status-ok-bg', minRatio: 4.5 },
  {
    label: 'status warn text on bg',
    fg: '--status-warn-text',
    bg: '--status-warn-bg',
    minRatio: 4.5,
  },
  {
    label: 'status danger text on bg',
    fg: '--status-danger-text',
    bg: '--status-danger-bg',
    minRatio: 4.5,
  },
  { label: 'control border on surface', fg: '--border-control', bg: '--bg-surface', minRatio: 3.0 },
  { label: 'control border on canvas', fg: '--border-control', bg: '--bg-canvas', minRatio: 3.0 },
  { label: 'focus ring on canvas', fg: '--focus-ring', bg: '--bg-canvas', minRatio: 3.0 },
  { label: 'focus ring on surface', fg: '--focus-ring', bg: '--bg-surface', minRatio: 3.0 },
];

let failed = false;
for (const pair of pairs) {
  const fgHex = tokens[pair.fg];
  const bgHex = tokens[pair.bg];
  if (!fgHex || !bgHex) {
    console.error(`MISSING TOKEN for "${pair.label}": ${pair.fg} or ${pair.bg}`);
    failed = true;
    continue;
  }
  const ratio = contrastRatio(fgHex, bgHex);
  const ok = ratio >= pair.minRatio;
  if (!ok) failed = true;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${ratio.toFixed(2)}:1 (min ${pair.minRatio}:1) — ${pair.label} (${fgHex} / ${bgHex})`,
  );
}

const fontsDir = join(process.cwd(), 'public/fonts');
const woff2Files = readdirSync(fontsDir).filter((file) => file.endsWith('.woff2'));
const totalFontBytes = woff2Files.reduce(
  (sum, file) => sum + statSync(join(fontsDir, file)).size,
  0,
);

if (woff2Files.length === 0 || woff2Files.length > 2) {
  console.error(`FAIL font file count: expected 1..2 .woff2 files, got ${woff2Files.length}`);
  failed = true;
}
if (totalFontBytes > 60 * 1024) {
  console.error(`FAIL font budget: ${totalFontBytes} bytes exceeds 61440 bytes`);
  failed = true;
} else {
  console.log(
    `PASS font budget: ${woff2Files.length} file(s), ${totalFontBytes} bytes (<= 61440 bytes)`,
  );
}

if (failed) {
  process.exit(1);
}
