const DEFAULT_CONTACT_EMAIL = 'kontakt@pyclab.pl';

type EnvMap = Record<string, string | boolean | undefined>;

function readPublicEnv(envOverride?: EnvMap): EnvMap {
  if (envOverride) return envOverride;
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    return import.meta.env as EnvMap;
  }
  return {};
}

/**
 * Enables reversible hand-to-hand direct-contact mode when `PUBLIC_DIRECT_CONTACT_MODE` is `'1'` or `'true'`.
 * Defaults to `false` so local dev, CI, staging, and future Stripe launches use the full cart/checkout flow.
 */
export function isDirectContactMode(envOverride?: EnvMap): boolean {
  const raw = readPublicEnv(envOverride).PUBLIC_DIRECT_CONTACT_MODE;
  if (raw === true) return true;
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

/**
 * Public contact email used in direct-contact mailto links (defaults to `kontakt@pyclab.pl`).
 */
export function getDirectContactEmail(envOverride?: EnvMap): string {
  const raw = readPublicEnv(envOverride).PUBLIC_CONTACT_EMAIL;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return DEFAULT_CONTACT_EMAIL;
}

/**
 * Builds a pre-filled Polish `mailto:` inquiry URL for a specific drop product variant.
 */
export function buildDirectOrderMailto(input: {
  productTitle: string;
  variantLabel: string;
  priceFormatted: string;
  sku?: string;
  contactEmail?: string;
}): string {
  const email = input.contactEmail?.trim() || DEFAULT_CONTACT_EMAIL;
  const subject = `Zamówienie: ${input.productTitle} — ${input.variantLabel}`;
  const lines = [
    'Cześć,',
    '',
    'chcę zamówić:',
    `- Model: ${input.productTitle}`,
    `- Wariant: ${input.variantLabel}`,
    ...(input.sku ? [`- SKU: ${input.sku}`] : []),
    `- Cena: ${input.priceFormatted}`,
    '- Liczba sztuk: 1',
    '',
    'Daj znać, jak możemy umówić odbiór osobisty lub wysyłkę.',
  ];
  const params = new URLSearchParams({
    subject,
    body: lines.join('\n'),
  });
  // `URLSearchParams` encodes spaces as `+`, which some mail clients render literally in `mailto:`.
  return `mailto:${email}?${params.toString().replaceAll('+', '%20')}`;
}
