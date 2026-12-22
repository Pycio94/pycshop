import { describe, expect, it } from 'vitest';
import {
  buildDirectOrderMailto,
  getDirectContactEmail,
  isDirectContactMode,
} from '../../src/lib/client/contact-mode';
import { DirectInquiryInputSchema, isValidBuyerContact } from '../../src/lib/domain/inquiries';
import { renderOutboxEmail } from '../../src/lib/email/templates/index';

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

  it('validates inquiry schema (email or Polish phone) and escapes HTML in inquiry email', () => {
    expect(isValidBuyerContact('jan@example.pl')).toBe(true);
    expect(isValidBuyerContact('+48 600 123 456')).toBe(true);
    expect(isValidBuyerContact('600123456')).toBe(true);
    expect(isValidBuyerContact('12345')).toBe(false);
    expect(isValidBuyerContact('not-a-contact')).toBe(false);

    expect(
      DirectInquiryInputSchema.safeParse({
        variantId: 'p1:v1',
        qty: 2,
        buyerName: 'Anna',
        buyerContact: '600 111 222',
        note: 'Odbiór w Świdniku',
      }).success,
    ).toBe(true);

    expect(
      DirectInquiryInputSchema.safeParse({
        variantId: 'p1:v1',
        qty: 1,
        buyerName: 'A',
        buyerContact: 'bad',
        extraPriceMinor: 1,
      }).success,
    ).toBe(false);

    const rendered = renderOutboxEmail(
      'direct_order_inquiry',
      JSON.stringify({
        productTitle: 'Mikołaj',
        variantLabel: 'Standard',
        sku: '0002',
        qty: 2,
        unitPriceMinor: 4900,
        totalMinor: 9800,
        buyerName: '<script>alert(1)</script>',
        buyerContact: 'anna@example.pl',
        note: 'Line 1\n<b>Line 2</b>',
      }),
    );

    expect(rendered.subject).toContain('[pyclab zapytanie]');
    expect(rendered.subject).toContain('Mikołaj × 2');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered.html).toContain('&lt;b&gt;Line 2&lt;/b&gt;');
    expect(rendered.html).toContain('98,00');
    expect(rendered.text).toContain('SKU: 0002');
    expect(rendered.text).toContain('anna@example.pl');
  });
});
