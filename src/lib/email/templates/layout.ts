/**
 * Escapes untrusted text before interpolation into HTML email templates.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface RenderedEmailContent {
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

/**
 * Wraps email body HTML in a lightweight inline-CSS layout matching pycshop's palette.
 * Zero external fonts, trackers, or scripts to stay fast and privacy-safe.
 */
export function renderBaseEmailLayout(input: {
  title: string;
  preheader: string;
  bodyHtml: string;
  footerHtml: string;
}): string {
  const safeTitle = escapeHtml(input.title);
  const safePreheader = escapeHtml(input.preheader);

  return `<!doctype html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#eceff7;color:#16182e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.55;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${safePreheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eceff7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#f6f8fc;border:1px solid #d5dceb;border-radius:16px;padding:28px;">
          <tr>
            <td style="padding-bottom:16px;border-bottom:1px solid #d5dceb;">
              <span style="display:inline-block;background-color:#16182e;color:#f6f8fc;font-weight:700;font-size:13px;line-height:1;padding:8px 12px;border-radius:999px;letter-spacing:0.02em;">pycshop</span>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 0;font-size:15px;color:#16182e;">
              ${input.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding-top:16px;border-top:1px solid #d5dceb;font-size:12px;color:#555e7b;">
              ${input.footerHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
