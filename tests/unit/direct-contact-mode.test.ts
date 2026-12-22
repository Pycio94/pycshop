import { describe, expect, it } from 'vitest';
import {
  buildDirectOrderMailto,
  getDirectContactEmail,
  isDirectContactMode,
} from '../../src/lib/client/contact-mode';

describe('direct-contact (hand-to-hand) mode helpers', () => {
  it('defaults to false and turns on only for explicit 1/true values', () => {
    expect(isDirectContactMode({})).toBe(false);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: '' })).toBe(false);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: '0' })).toBe(false);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: 'false' })).toBe(false);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: '1' })).toBe(true);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: 'true' })).toBe(true);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: ' TRUE ' })).toBe(true);
    expect(isDirectContactMode({ PUBLIC_DIRECT_CONTACT_MODE: true })).toBe(true);
  });

  it('resolves contact email with kontakt@pyclab.pl fallback', () => {
    expect(getDirectContactEmail({})).toBe('kontakt@pyclab.pl');
    expect(getDirectContactEmail({ PUBLIC_CONTACT_EMAIL: '  ' })).toBe('kontakt@pyclab.pl');
    expect(getDirectContactEmail({ PUBLIC_CONTACT_EMAIL: 'zamowienia@pyclab.pl' })).toBe(
      'zamowienia@pyclab.pl',
    );
  });

  it('builds a clean percent-encoded Polish mailto URL with SKU and price', () => {
    const href = buildDirectOrderMailto({
      productTitle: 'Mikołaj Świąteczny',
      variantLabel: 'Standard · Magnes 10×2 mm',
      priceFormatted: '49,00 zł',
      sku: '0002',
    });

    expect(href.startsWith('mailto:kontakt@pyclab.pl?')).toBe(true);
    expect(href).not.toContain('+');

    const query = href.split('?')[1] ?? '';
    const parsed = new URLSearchParams(query.replaceAll('%20', '+'));
    expect(parsed.get('subject')).toBe(
      'Zamówienie: Mikołaj Świąteczny — Standard · Magnes 10×2 mm',
    );
    const body = parsed.get('body') ?? '';
    expect(body).toContain('Model: Mikołaj Świąteczny');
    expect(body).toContain('Wariant: Standard · Magnes 10×2 mm');
    expect(body).toContain('SKU: 0002');
    expect(body).toContain('Cena: 49,00 zł');
  });

  it('omits SKU line when not provided and honors custom recipient', () => {
    const href = buildDirectOrderMailto({
      productTitle: 'Prezent',
      variantLabel: 'Standard',
      priceFormatted: '29,00 zł',
      contactEmail: 'biuro@pyclab.pl',
    });
    expect(href.startsWith('mailto:biuro@pyclab.pl?')).toBe(true);
    const body = decodeURIComponent(href.split('body=')[1] ?? '');
    expect(body).not.toContain('SKU:');
  });
});
