import { formatPln } from '../../domain/money.ts';
import { escapeHtml, renderBaseEmailLayout, type RenderedEmailContent } from './layout.ts';

export interface OrderConfirmationPayload {
  publicNumber: string;
  totalMinor: number;
  statusUrl: string;
}

export interface OrderShippedPayload {
  publicNumber: string;
  trackingNumber: string;
  statusUrl: string;
}

export interface OrderCancelledPayload {
  publicNumber: string;
  reason?: string;
  statusUrl: string;
}

export interface OwnerAlertPayload {
  title: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface DirectOrderInquiryPayload {
  productTitle: string;
  variantLabel: string;
  sku: string;
  qty: number;
  unitPriceMinor: number;
  totalMinor: number;
  buyerName: string;
  buyerContact: string;
  note?: string;
}

/**
 * Transactional order confirmation email (no marketing copy or List-Unsubscribe header).
 */
export function renderOrderConfirmationEmail(
  payload: OrderConfirmationPayload,
): RenderedEmailContent {
  const safeNum = escapeHtml(payload.publicNumber);
  const safeUrl = escapeHtml(payload.statusUrl);
  const totalFormatted = formatPln(payload.totalMinor);
  const subject = `Potwierdzenie zamówienia ${payload.publicNumber} — pyclab`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#16182e;">Dziękujemy za zamówienie ${safeNum}</h1>
<p style="margin:0 0 12px;color:#48506c;">Twoja płatność została zaksięgowana. Łączna kwota: <strong>${escapeHtml(totalFormatted)}</strong>.</p>
<p style="margin:0 0 20px;">
  <a href="${safeUrl}" style="display:inline-block;background-color:#16182e;color:#f6f8fc;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Sprawdź status zamówienia</a>
</p>`;

  const footerHtml = `<p style="margin:0;">Wiadomość transakcyjna dotycząca zamówienia ${safeNum}.</p>`;

  const text = [
    `Potwierdzenie zamówienia ${payload.publicNumber} — pyclab`,
    '',
    `Twoja płatność została zaksięgowana. Kwota: ${totalFormatted}.`,
    `Status zamówienia: ${payload.statusUrl}`,
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: `Zamówienie ${payload.publicNumber} zostało opłacone (${totalFormatted}).`,
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}

/**
 * Transactional shipping notification with tracking number.
 */
export function renderOrderShippedEmail(payload: OrderShippedPayload): RenderedEmailContent {
  const safeNum = escapeHtml(payload.publicNumber);
  const safeTracking = escapeHtml(payload.trackingNumber);
  const safeUrl = escapeHtml(payload.statusUrl);
  const subject = `Zamówienie ${payload.publicNumber} zostało wysłane — pyclab`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#16182e;">Paczka jest w drodze!</h1>
<p style="margin:0 0 12px;color:#48506c;">Twoje zamówienie <strong>${safeNum}</strong> zostało nadane.</p>
<p style="margin:0 0 16px;padding:12px 14px;background-color:#eceff7;border-radius:10px;font-size:14px;">Numer przesyłki: <strong>${safeTracking}</strong></p>
<p style="margin:0;">
  <a href="${safeUrl}" style="display:inline-block;background-color:#16182e;color:#f6f8fc;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Szczegóły zamówienia</a>
</p>`;

  const footerHtml = `<p style="margin:0;">Wiadomość transakcyjna dotycząca wysyłki zamówienia ${safeNum}.</p>`;

  const text = [
    `Zamówienie ${payload.publicNumber} zostało wysłane — pyclab`,
    '',
    `Numer przesyłki: ${payload.trackingNumber}`,
    `Szczegóły zamówienia: ${payload.statusUrl}`,
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: `Paczka dla zamówienia ${payload.publicNumber} została nadana (${payload.trackingNumber}).`,
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}

/**
 * Transactional cancellation / refund notice.
 */
export function renderOrderCancelledEmail(payload: OrderCancelledPayload): RenderedEmailContent {
  const safeNum = escapeHtml(payload.publicNumber);
  const safeUrl = escapeHtml(payload.statusUrl);
  const safeReason = payload.reason ? escapeHtml(payload.reason) : '';
  const subject = `Aktualizacja zamówienia ${payload.publicNumber} — pyclab`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#16182e;">Zamówienie ${safeNum} zostało anulowane</h1>
<p style="margin:0 0 12px;color:#48506c;">Informujemy o anulowaniu Twojego zamówienia${safeReason ? `: ${safeReason}` : '.'}</p>
<p style="margin:0;">
  <a href="${safeUrl}" style="display:inline-block;background-color:#16182e;color:#f6f8fc;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Zobacz podsumowanie</a>
</p>`;

  const footerHtml = `<p style="margin:0;">Wiadomość transakcyjna dotycząca zamówienia ${safeNum}.</p>`;

  const text = [
    `Zamówienie ${payload.publicNumber} zostało anulowane — pyclab`,
    '',
    payload.reason ? `Powód: ${payload.reason}` : 'Zamówienie zostało anulowane.',
    `Podsumowanie: ${payload.statusUrl}`,
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: `Zamówienie ${payload.publicNumber} zostało anulowane.`,
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}

/**
 * Internal owner alert email.
 */
export function renderOwnerAlertEmail(payload: OwnerAlertPayload): RenderedEmailContent {
  const safeTitle = escapeHtml(payload.title);
  const safeMessage = escapeHtml(payload.message);
  const safeDetails = payload.details ? escapeHtml(JSON.stringify(payload.details, null, 2)) : '';
  const subject = `[pyclab alert] ${payload.title}`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.25;color:#9f1c2c;">${safeTitle}</h1>
<p style="margin:0 0 12px;color:#16182e;">${safeMessage}</p>
${safeDetails ? `<pre style="margin:0;padding:12px;background-color:#eceff7;border-radius:8px;font-size:12px;overflow:auto;">${safeDetails}</pre>` : ''}`;

  const footerHtml = `<p style="margin:0;">Automatyczne powiadomienie systemowe pyclab.</p>`;

  const text = [
    subject,
    '',
    payload.message,
    payload.details ? `\n${JSON.stringify(payload.details, null, 2)}` : '',
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: payload.message,
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}

/**
 * Direct hand-to-hand order inquiry email sent to the owner via Resend outbox.
 */
export function renderDirectOrderInquiryEmail(
  payload: DirectOrderInquiryPayload,
): RenderedEmailContent {
  const safeProduct = escapeHtml(payload.productTitle);
  const safeVariant = escapeHtml(payload.variantLabel);
  const safeSku = escapeHtml(payload.sku);
  const safeBuyerName = escapeHtml(payload.buyerName);
  const safeBuyerContact = escapeHtml(payload.buyerContact);
  const safeNote = payload.note ? escapeHtml(payload.note) : '';
  const unitFormatted = formatPln(payload.unitPriceMinor);
  const totalFormatted = formatPln(payload.totalMinor);
  const subject = `[pyclab zapytanie] ${payload.productTitle} × ${payload.qty} — ${payload.buyerName}`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.25;color:#16182e;">Nowe zapytanie o zamówienie bezpośrednie</h1>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;background-color:#eceff7;border-radius:10px;padding:12px 14px;font-size:14px;color:#16182e;">
  <tr><td style="padding:3px 0;"><strong>Model:</strong> ${safeProduct}</td></tr>
  <tr><td style="padding:3px 0;"><strong>Wariant:</strong> ${safeVariant}</td></tr>
  <tr><td style="padding:3px 0;"><strong>SKU:</strong> ${safeSku}</td></tr>
  <tr><td style="padding:3px 0;"><strong>Liczba sztuk:</strong> ${payload.qty} (cena szt.: ${escapeHtml(unitFormatted)})</td></tr>
  <tr><td style="padding:3px 0;"><strong>Łącznie:</strong> ${escapeHtml(totalFormatted)}</td></tr>
</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;font-size:14px;color:#16182e;">
  <tr><td style="padding:3px 0;"><strong>Imię:</strong> ${safeBuyerName}</td></tr>
  <tr><td style="padding:3px 0;"><strong>Kontakt:</strong> ${safeBuyerContact}</td></tr>
  ${safeNote ? `<tr><td style="padding:8px 0 0;"><strong>Wiadomość:</strong><br/>${safeNote.replaceAll('\n', '<br/>')}</td></tr>` : ''}
</table>
<p style="margin:0;font-size:13px;color:#48506c;">Po sprzedaży odejmij sztukę w panelu <strong>/admin/stock</strong> (powód: „Sprzedaż bezpośrednia”).</p>`;

  const footerHtml = `<p style="margin:0;">Wiadomość wysłana z formularza zamówienia bezpośredniego pyclab.</p>`;

  const text = [
    subject,
    '',
    `Model: ${payload.productTitle}`,
    `Wariant: ${payload.variantLabel}`,
    `SKU: ${payload.sku}`,
    `Liczba sztuk: ${payload.qty} (cena szt.: ${unitFormatted})`,
    `Łącznie: ${totalFormatted}`,
    '',
    `Imię: ${payload.buyerName}`,
    `Kontakt: ${payload.buyerContact}`,
    ...(payload.note ? [`Wiadomość: ${payload.note}`] : []),
    '',
    'Po sprzedaży odejmij sztukę w panelu /admin/stock.',
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: `${payload.buyerName} pyta o ${payload.productTitle} (${payload.qty} szt., ${totalFormatted}).`,
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}
