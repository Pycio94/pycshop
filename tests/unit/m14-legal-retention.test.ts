import { describe, expect, it } from 'vitest';
import { legalDocuments, legalMeta } from '../../src/i18n/legal-pl';
import { pl } from '../../src/i18n/pl';
import { LEGAL_CONSENT_VERSION, RETENTION_DAYS } from '../../src/lib/domain/legal';
import { WAITLIST_CONSENT_VERSION } from '../../src/lib/domain/waitlist';

describe('M14 legal pack, consent version, and checkout obligation validation', () => {
  it('shares a single LEGAL_CONSENT_VERSION between legal docs, orders, and waitlist', () => {
    expect(LEGAL_CONSENT_VERSION).toBe('2026-12-21-v1');
    expect(legalMeta.version).toBe(LEGAL_CONSENT_VERSION);
    expect(WAITLIST_CONSENT_VERSION).toBe(LEGAL_CONSENT_VERSION);
    expect(pl.checkout.payCta).toBe('Zamawiam z obowiązkiem zapłaty');
  });

  it('defines the locked Gate G3 retention schedule', () => {
    expect(RETENTION_DAYS).toEqual({
      orderPiiAnonymize: 2190,
      unreferencedReservation: 30,
      sentEmailOutbox: 30,
      deadLetterEmailOutbox: 90,
      pendingWaitlist: 7,
      unsubscribedWaitlist: 30,
      paymentEvents: 180,
      auditLog: 730,
    });
  });

  it('provides complete Polish legal documents with mandatory disclosures and zero draft stubs', () => {
    const slugs = ['regulamin', 'polityka-prywatnosci', 'cookies', 'dostawa-i-zwroty'] as const;
    for (const slug of slugs) {
      const doc = legalDocuments[slug];
      expect(doc.updatedAt).toBe(LEGAL_CONSENT_VERSION);
      expect(doc.sections.length).toBeGreaterThanOrEqual(3);
      const serialized = JSON.stringify(doc);
      expect(serialized).not.toContain('bramka G3');
      expect(serialized).not.toContain('v1-draft-m9');
    }

    const regulaminText = JSON.stringify(legalDocuments.regulamin);
    expect(regulaminText).toContain('Zamawiam z obowiązkiem zapłaty');
    expect(regulaminText).toContain('14 dni');
    expect(regulaminText).toContain('200,00 zł');
    expect(regulaminText).toContain('2023/988');
    expect(regulaminText).toContain('10 × 2 mm');

    const privacyText = JSON.stringify(legalDocuments['polityka-prywatnosci']);
    expect(privacyText).toContain('Resend');
    expect(privacyText).toContain('SCCs');
    expect(privacyText).toContain('2190 dni');
    expect(privacyText).toContain('uodo.gov.pl');

    const cookiesText = JSON.stringify(legalDocuments.cookies);
    expect(cookiesText).toContain('__Host-sid');
    expect(cookiesText).toContain('cart:v1');

    const shippingText = JSON.stringify(legalDocuments['dostawa-i-zwroty']);
    expect(shippingText).toContain('11,99 zł');
    expect(shippingText).toContain('200,00 zł');
    expect(shippingText).toContain('Wzór formularza odstąpienia od umowy');
  });
});
