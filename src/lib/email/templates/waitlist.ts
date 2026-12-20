import { escapeHtml, renderBaseEmailLayout, type RenderedEmailContent } from './layout.ts';

export interface WaitlistConfirmPayload {
  confirmUrl: string;
  expiresHours?: number;
}

export interface DropAlertPayload {
  dropTitle: string;
  dropUrl: string;
  unsubscribeUrl: string;
  unsubscribeApiUrl: string;
}

/**
 * Transactional double opt-in email (no marketing copy, no List-Unsubscribe header).
 */
export function renderWaitlistConfirmEmail(payload: WaitlistConfirmPayload): RenderedEmailContent {
  const safeUrl = escapeHtml(payload.confirmUrl);
  const hours = payload.expiresHours ?? 48;
  const subject = 'Potwierdź zapis na listę oczekujących — pycshop';

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#16182e;">Potwierdź swój adres e-mail</h1>
<p style="margin:0 0 16px;color:#48506c;">Otrzymaliśmy prośbę o zapis na listę oczekujących na kolejne krótkie serie druków 3D w pycshop.</p>
<p style="margin:0 0 20px;">
  <a href="${safeUrl}" style="display:inline-block;background-color:#16182e;color:#f6f8fc;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Potwierdzam zapis</a>
</p>
<p style="margin:0 0 8px;font-size:13px;color:#555e7b;">Link jest ważny przez ${hours} godz. Potwierdzenie wymaga kliknięcia przycisku na stronie.</p>
<p style="margin:0;font-size:12px;word-break:break-all;color:#555e7b;">${safeUrl}</p>`;

  const footerHtml = `<p style="margin:0;">Jeśli to nie Ty się zapisywałeś, zignoruj tę wiadomość — adres nie zostanie dodany bez potwierdzenia.</p>`;

  const text = [
    'Potwierdź swój adres e-mail — pycshop',
    '',
    'Otrzymaliśmy prośbę o zapis na listę oczekujących na kolejne dropy pycshop.',
    `Potwierdź zapis (ważny ${hours} godz.): ${payload.confirmUrl}`,
    '',
    'Jeśli to nie Ty się zapisywałeś, zignoruj tę wiadomość.',
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: 'Kliknij przycisk na stronie, aby potwierdzić zapis na powiadomienia o dropach.',
      bodyHtml,
      footerHtml,
    }),
    text,
  };
}

/**
 * Marketing drop-opening alert with visible unsubscribe link and RFC 8058 one-click headers.
 */
export function renderDropAlertEmail(payload: DropAlertPayload): RenderedEmailContent {
  const safeTitle = escapeHtml(payload.dropTitle);
  const safeDropUrl = escapeHtml(payload.dropUrl);
  const safeUnsubUrl = escapeHtml(payload.unsubscribeUrl);
  const subject = `Startuje ${payload.dropTitle} — pycshop`;

  const bodyHtml = `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#16182e;">${safeTitle}</h1>
<p style="margin:0 0 16px;color:#48506c;">Nowa krótka seria druków 3D jest już gotowa. Liczba sztuk jest ograniczona.</p>
<p style="margin:0 0 16px;">
  <a href="${safeDropUrl}" style="display:inline-block;background-color:#4338ca;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Zobacz drop</a>
</p>
<p style="margin:0;font-size:12px;word-break:break-all;color:#555e7b;">${safeDropUrl}</p>`;

  const footerHtml = `<p style="margin:0 0 6px;">Otrzymujesz tę wiadomość, ponieważ zapisałeś się na listę oczekujących pycshop.</p>
<p style="margin:0;"><a href="${safeUnsubUrl}" style="color:#4338ca;">Wypisz się z powiadomień o dropach</a></p>`;

  const text = [
    `${payload.dropTitle} — pycshop`,
    '',
    'Nowa krótka seria druków 3D jest już dostępna.',
    `Zobacz drop: ${payload.dropUrl}`,
    '',
    `Wypisz się: ${payload.unsubscribeUrl}`,
  ].join('\n');

  return {
    subject,
    html: renderBaseEmailLayout({
      title: subject,
      preheader: `Nowa krótka seria ${payload.dropTitle} startuje w pycshop.`,
      bodyHtml,
      footerHtml,
    }),
    text,
    headers: {
      'List-Unsubscribe': `<${payload.unsubscribeApiUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
