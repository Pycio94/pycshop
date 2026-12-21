import { check } from 'k6';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

// Expected 409 INSUFFICIENT_STOCK after sell-out must not count as an error.
http.setResponseCallback(http.expectedStatuses(200, 201, 409));

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:4321').replace(/\/+$/, '');
const TURNSTILE_TOKEN = __ENV.TURNSTILE_TOKEN || 'XXXX.DUMMY.TOKEN.XXXX';
const VUS = Number(__ENV.VUS || 100);

const VARIANTS = [
  'prod-mikolaj-crash:std-mag',
  'prod-mikolaj-crash:std-okno',
  'prod-mikolaj-crash:xl-okno',
  'prod-renifer-crash:std-mag',
  'prod-renifer-crash:std-okno',
  'prod-sanie-crash:std-mag',
  'prod-prezent-crash:czerw',
  'prod-prezent-crash:nieb',
];

const holdsWon = new Counter('holds_won');
const holdsSoldOut = new Counter('holds_sold_out');
const ordersCreated = new Counter('orders_created');
const unexpectedErrors = new Counter('unexpected_errors');

export const options = {
  scenarios: {
    drop_opening: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: '60s',
    },
  },
  thresholds: {
    'http_req_failed{expected_outcome:true}': ['rate<0.01'],
    'http_req_duration{endpoint:home}': ['p(95)<500'],
    'http_req_duration{endpoint:drop}': ['p(95)<250'],
    'http_req_duration{endpoint:stock}': ['p(95)<250'],
    'http_req_duration{endpoint:reserve}': ['p(95)<500'],
    'http_req_duration{endpoint:checkout}': ['p(95)<800'],
  },
};

export default function () {
  const ip = `203.0.113.${(__VU % 250) + 1}`;
  const baseHeaders = {
    'CF-Connecting-IP': ip,
    Origin: BASE_URL,
    'Sec-Fetch-Site': 'same-origin',
  };

  // 1. Browse Home
  const homeRes = http.get(`${BASE_URL}/`, {
    headers: baseHeaders,
    tags: { endpoint: 'home' },
  });
  if (!check(homeRes, { 'home 200': (r) => r.status === 200 })) {
    unexpectedErrors.add(1);
    return;
  }

  // 2. Poll drop state and live stock
  const dropRes = http.get(`${BASE_URL}/api/v1/drop`, {
    headers: { ...baseHeaders, Accept: 'application/json' },
    tags: { endpoint: 'drop' },
  });
  if (!check(dropRes, { 'drop 200': (r) => r.status === 200 })) {
    unexpectedErrors.add(1);
    return;
  }

  const stockRes = http.get(`${BASE_URL}/api/v1/stock`, {
    headers: { ...baseHeaders, Accept: 'application/json' },
    tags: { endpoint: 'stock' },
  });
  if (!check(stockRes, { 'stock 200': (r) => r.status === 200 })) {
    unexpectedErrors.add(1);
    return;
  }

  // 3. Race to reserve one unit (round-robin across active variants)
  const variantId = VARIANTS[(__VU - 1) % VARIANTS.length];
  const reserveRes = http.post(
    `${BASE_URL}/api/v1/reservations`,
    JSON.stringify({
      items: [{ variantId, qty: 1 }],
      turnstileToken: TURNSTILE_TOKEN,
    }),
    {
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': `k6-vu-${__VU}-${__ITER}`,
      },
      tags: { endpoint: 'reserve' },
    },
  );

  if (reserveRes.status === 201 || reserveRes.status === 200) {
    holdsWon.add(1);
  } else if (reserveRes.status === 409) {
    holdsSoldOut.add(1);
    return;
  } else {
    unexpectedErrors.add(1);
    return;
  }

  // 4. Complete checkout (uses FakePaymentProvider on local preview / test mode)
  const checkoutRes = http.post(
    `${BASE_URL}/api/v1/checkout`,
    JSON.stringify({
      fullName: `Tester ${__VU}`,
      email: `vu${__VU}@example.pl`,
      phone: '501234567',
      acceptedTerms: true,
      shippingMethod: 'inpost_locker',
      shippingData: { lockerCode: 'WAW01A' },
    }),
    {
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      tags: { endpoint: 'checkout' },
    },
  );

  if (check(checkoutRes, { 'checkout 200': (r) => r.status === 200 })) {
    ordersCreated.add(1);
  } else {
    unexpectedErrors.add(1);
  }
}
