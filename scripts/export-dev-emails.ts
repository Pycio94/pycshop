import fs from 'node:fs';
import path from 'node:path';
import { renderOutboxEmail } from '../src/lib/email/templates/index.ts';

const outDir = path.resolve('.dev/emails');
fs.mkdirSync(outDir, { recursive: true });

const samples: Array<{ name: string; kind: string; payload: Record<string, unknown> }> = [
  {
    name: 'waitlist-confirm',
    kind: 'waitlist_confirm',
    payload: {
      confirmUrl: 'http://127.0.0.1:4321/lista/potwierdz?token=DEMO_CONFIRM_TOKEN',
      expiresHours: 48,
    },
  },
  {
    name: 'drop-alert',
    kind: 'drop_alert',
    payload: {
      dropTitle: 'Drop #01 — Świąteczny Crash',
      dropUrl: 'http://127.0.0.1:4321/',
      unsubscribeUrl: 'http://127.0.0.1:4321/lista/wypisz?token=DEMO_UNSUB_TOKEN',
      unsubscribeApiUrl: 'http://127.0.0.1:4321/api/v1/waitlist/unsubscribe?token=DEMO_UNSUB_TOKEN',
    },
  },
  {
    name: 'order-confirmation',
    kind: 'order_confirmation',
    payload: {
      publicNumber: 'PYC-2026-0001',
      totalMinor: 6599,
      statusUrl: 'http://127.0.0.1:4321/zamowienie/DEMO_ORDER_TOKEN',
    },
  },
  {
    name: 'order-shipped',
    kind: 'order_shipped',
    payload: {
      publicNumber: 'PYC-2026-0001',
      trackingNumber: '620000123456789012345678',
      statusUrl: 'http://127.0.0.1:4321/zamowienie/DEMO_ORDER_TOKEN',
    },
  },
  {
    name: 'order-cancelled',
    kind: 'order_cancelled',
    payload: {
      publicNumber: 'PYC-2026-0001',
      reason: 'Anulowano na prośbę kupującego.',
      statusUrl: 'http://127.0.0.1:4321/zamowienie/DEMO_ORDER_TOKEN',
    },
  },
  {
    name: 'owner-alert',
    kind: 'owner_alert',
    payload: {
      title: 'Outbox dead-letter',
      message: 'Nie udało się wysłać wiadomości po 4 próbach.',
      details: { outboxId: '01DEMO', kind: 'drop_alert', attempts: 4 },
    },
  },
];

for (const sample of samples) {
  const rendered = renderOutboxEmail(sample.kind, JSON.stringify(sample.payload));
  fs.writeFileSync(path.join(outDir, `${sample.name}.html`), rendered.html, 'utf8');
  fs.writeFileSync(path.join(outDir, `${sample.name}.txt`), rendered.text, 'utf8');
}

console.log(`Exported ${samples.length} sample email previews to ${outDir}`);
