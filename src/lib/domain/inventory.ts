import { z } from 'zod';
import { ApiError } from '../http/error-format';
import { sha256Hex } from '../security/hmac';
import { getDropState, selectCurrentDrop } from './drop-state';
import {
  FREE_LOCKER_SHIPPING_THRESHOLD_MINOR,
  getShippingOptions,
  resolveEffectiveParcelSize,
  type ParcelSize,
  type ShippingOption,
} from './shipping';
import { classifyVariantStock } from './stock';

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_ACTIVE_HOLDS_PER_IP = 10;

export const ReserveItemSchema = z
  .object({
    variantId: z.string().trim().min(1).max(160),
    qty: z.number().int().min(1).max(20),
  })
  .strict();

export const ReserveInputSchema = z
  .object({
    items: z.array(ReserveItemSchema).min(1).max(5),
    expectedTotalMinor: z.number().int().positive().optional(),
    turnstileToken: z.string().trim().min(1).max(4096).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (const [idx, item] of data.items.entries()) {
      if (seen.has(item.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', idx, 'variantId'],
          message: `Duplicate variantId "${item.variantId}" in reservation request.`,
        });
      }
      seen.add(item.variantId);
    }
  });

export type ReserveItemInput = z.infer<typeof ReserveItemSchema>;
export type ReserveInput = z.infer<typeof ReserveInputSchema>;

interface DropRow {
  id: string;
  opens_at: number;
  closes_at: number | null;
  closed_early_at: number | null;
  sales_enabled: number;
  max_items_per_order: number;
  hold_minutes: number;
}

interface VariantRow {
  id: string;
  sku: string;
  product_id: string;
  drop_id: string;
  label: string;
  price_minor: number;
  edition_size: number;
  stock_adjustment: number;
  sold: number;
  reserved: number;
  max_per_order: number;
  parcel_size: ParcelSize;
  weight_g: number | null;
  is_active: number;
}

interface ReservationRow {
  id: string;
  session_hash: string;
  payload_hash: string | null;
  status: string;
  created_at: number;
  expires_at: number;
}

interface ReservationItemRow {
  variant_id: string;
  qty: number;
  unit_price_minor: number;
  parcel_size: ParcelSize;
  weight_g: number | null;
}

export interface ReservationItemSnapshot {
  variantId: string;
  qty: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface ReservationView {
  id: string;
  status: string;
  createdAt: number;
  expiresAt: number;
  remainingMs: number;
  items: ReservationItemSnapshot[];
  subtotalMinor: number;
  maxParcelSize: ParcelSize;
  totalWeightG: number;
  freeLockerShippingThresholdMinor: number;
  shippingOptions: ShippingOption[];
  currency: 'PLN';
}

export interface ReserveStockResult {
  reservation: ReservationView;
  serverNow: number;
  idempotentReplay: boolean;
}

/**
 * Generates a sortable 26-character Crockford Base32 ULID using Web Crypto randomness.
 */
export function generateUlid(nowMs = Date.now()): string {
  let time = Math.max(0, Math.floor(nowMs));
  let timePart = '';
  for (let i = 0; i < 10; i++) {
    timePart = CROCKFORD_BASE32[time % 32] + timePart;
    time = Math.floor(time / 32);
  }

  const randomBytes = new Uint8Array(10);
  crypto.getRandomValues(randomBytes);
  let randBits = 0n;
  for (const byte of randomBytes) {
    randBits = (randBits << 8n) | BigInt(byte);
  }

  let randPart = '';
  for (let i = 0; i < 16; i++) {
    const idx = Number(randBits & 31n);
    randPart = CROCKFORD_BASE32[idx] + randPart;
    randBits >>= 5n;
  }

  return `${timePart}${randPart}`;
}

/**
 * Computes a deterministic SHA-256 hash of sorted `variantId:qty` pairs for idempotency checks.
 */
export async function computePayloadHash(items: ReserveItemInput[]): Promise<string> {
  const canonical = [...items]
    .sort((a, b) => a.variantId.localeCompare(b.variantId))
    .map((item) => `${item.variantId}:${item.qty}`)
    .join('|');
  return sha256Hex(canonical);
}

function buildReservationView(
  row: ReservationRow,
  items: ReservationItemRow[],
  nowMs: number,
): ReservationView {
  const itemViews: ReservationItemSnapshot[] = items.map((item) => ({
    variantId: item.variant_id,
    qty: item.qty,
    unitPriceMinor: item.unit_price_minor,
    lineTotalMinor: item.qty * item.unit_price_minor,
  }));
  const subtotalMinor = itemViews.reduce((sum, item) => sum + item.lineTotalMinor, 0);
  const maxParcelSize = resolveEffectiveParcelSize(
    items.map((item) => ({
      parcelSize: item.parcel_size,
      weightG: item.weight_g,
      qty: item.qty,
    })),
  );
  const totalWeightG = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.weight_g ?? 0)) * item.qty,
    0,
  );
  const shippingOptions = getShippingOptions(maxParcelSize, subtotalMinor);

  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    remainingMs: Math.max(0, row.expires_at - nowMs),
    items: itemViews,
    subtotalMinor,
    maxParcelSize,
    totalWeightG,
    freeLockerShippingThresholdMinor: FREE_LOCKER_SHIPPING_THRESHOLD_MINOR,
    shippingOptions,
    currency: 'PLN',
  };
}

async function loadReservationWithItems(
  db: D1Database,
  row: ReservationRow,
  nowMs: number,
): Promise<ReservationView> {
  const itemsRes = await db
    .prepare(
      `SELECT ri.variant_id, ri.qty, ri.unit_price_minor, v.parcel_size, v.weight_g
       FROM reservation_items ri
       JOIN variants v ON v.id = ri.variant_id
       WHERE ri.reservation_id = ?
       ORDER BY ri.variant_id ASC`,
    )
    .bind(row.id)
    .all<ReservationItemRow>();

  return buildReservationView(row, itemsRes.results ?? [], nowMs);
}

function buildExpireExpiredStatements(db: D1Database, nowMs: number): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE variants
         SET reserved = reserved - (
           SELECT COALESCE(SUM(ri.qty), 0)
           FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           WHERE ri.variant_id = variants.id
             AND r.status = 'active'
             AND r.expires_at <= ?
         )
         WHERE id IN (
           SELECT ri.variant_id
           FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           WHERE r.status = 'active'
             AND r.expires_at <= ?
         )`,
      )
      .bind(nowMs, nowMs),
    db
      .prepare(
        `UPDATE orders
         SET status = 'expired'
         WHERE status = 'pending_payment'
           AND reservation_id IN (
             SELECT id FROM reservations WHERE status = 'active' AND expires_at <= ?
           )`,
      )
      .bind(nowMs),
    db
      .prepare(
        "UPDATE reservations SET status = 'expired' WHERE status = 'active' AND expires_at <= ?",
      )
      .bind(nowMs),
  ];
}

function buildReleaseSessionHoldStatements(
  db: D1Database,
  sessionHash: string,
  nowMs = Date.now(),
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `UPDATE variants
         SET reserved = reserved - (
           SELECT COALESCE(SUM(ri.qty), 0)
           FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           WHERE ri.variant_id = variants.id
             AND r.session_hash = ?
             AND r.status = 'active'
         )
         WHERE id IN (
           SELECT ri.variant_id
           FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           WHERE r.session_hash = ?
             AND r.status = 'active'
         )`,
      )
      .bind(sessionHash, sessionHash),
    db
      .prepare(
        `UPDATE orders
         SET status = 'cancelled', cancelled_at = ?
         WHERE status = 'pending_payment'
           AND reservation_id IN (
             SELECT id FROM reservations WHERE session_hash = ? AND status = 'active'
           )`,
      )
      .bind(nowMs, sessionHash),
    db
      .prepare(
        "UPDATE reservations SET status = 'released' WHERE session_hash = ? AND status = 'active'",
      )
      .bind(sessionHash),
  ];
}

/**
 * Releases all active holds past `expires_at` in one atomic batch (idempotent).
 */
export async function releaseExpiredHolds(
  db: D1Database,
  nowMs = Date.now(),
): Promise<{ expiredCount: number }> {
  const results = await db.batch(buildExpireExpiredStatements(db, nowMs));
  const expiredCount = Number(results[2]?.meta?.changes ?? 0);
  return { expiredCount };
}

/**
 * Releases the caller's active hold (and any expired holds) atomically (idempotent).
 */
export async function releaseSessionHold(
  db: D1Database,
  sessionHash: string,
  nowMs = Date.now(),
): Promise<{ released: boolean }> {
  const results = await db.batch([
    ...buildExpireExpiredStatements(db, nowMs),
    ...buildReleaseSessionHoldStatements(db, sessionHash, nowMs),
  ]);
  const releasedCount = Number(results[5]?.meta?.changes ?? 0);
  return { released: releasedCount > 0 };
}

/**
 * Reads the caller's active unexpired reservation (or `null` if none exists).
 */
export async function getCurrentReservation(
  db: D1Database,
  sessionHash: string,
  nowMs = Date.now(),
): Promise<ReservationView | null> {
  const row = await db
    .prepare(
      `SELECT id, session_hash, payload_hash, status, created_at, expires_at
       FROM reservations
       WHERE session_hash = ? AND status = 'active' AND expires_at > ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(sessionHash, nowMs)
    .first<ReservationRow>();

  if (!row) return null;
  return loadReservationWithItems(db, row, nowMs);
}

async function readAvailabilitySummary(
  db: D1Database,
  variantIds: string[],
): Promise<Array<{ variantId: string; state: string; remainingExact: number | null }>> {
  const placeholders = variantIds.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT id, sku, product_id, '' AS drop_id, label, price_minor, edition_size, stock_adjustment, sold, reserved, max_per_order, parcel_size, weight_g, is_active
       FROM variants
       WHERE id IN (${placeholders})`,
    )
    .bind(...variantIds)
    .all<VariantRow>();

  return (res.results ?? []).map((row) => {
    const cls = classifyVariantStock({
      editionSize: row.edition_size,
      stockAdjustment: row.stock_adjustment,
      sold: row.sold,
      reserved: row.reserved,
      isActive: row.is_active === 1,
    });
    return {
      variantId: row.id,
      state: cls.state,
      remainingExact: cls.remainingExact,
    };
  });
}

async function handleIdempotencyLookup(
  db: D1Database,
  sessionHash: string,
  idempotencyKey: string,
  payloadHash: string,
  nowMs: number,
): Promise<ReserveStockResult | null> {
  const existing = await db
    .prepare(
      `SELECT id, session_hash, payload_hash, status, created_at, expires_at
       FROM reservations
       WHERE session_hash = ? AND idempotency_key = ?
       LIMIT 1`,
    )
    .bind(sessionHash, idempotencyKey)
    .first<ReservationRow>();

  if (!existing) return null;

  if (existing.payload_hash && existing.payload_hash !== payloadHash) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Klucz idempotencji został już użyty dla innego koszyka.',
      409,
    );
  }

  const view = await loadReservationWithItems(db, existing, nowMs);
  return {
    reservation: view,
    serverNow: nowMs,
    idempotentReplay: true,
  };
}

/**
 * Atomically reserves stock in D1 (SPEC.md §3.4).
 * Exclusive writer of `variants.reserved`. Enforces drop window, caps, idempotency, price drift, and CHECK constraints.
 */
export async function reserveStock(
  db: D1Database,
  params: {
    sessionHash: string;
    ipHash: string;
    idempotencyKey?: string | null;
    input: unknown;
    nowMs?: number;
  },
): Promise<ReserveStockResult> {
  const nowMs = params.nowMs ?? Date.now();
  const parsed = ReserveInputSchema.safeParse(params.input);
  if (!parsed.success) {
    throw new ApiError('VALIDATION_FAILED', 'Nieprawidłowe dane rezerwacji.', 400, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  const { items, expectedTotalMinor } = parsed.data;
  const idempotencyKey = params.idempotencyKey?.trim() || null;
  const payloadHash = await computePayloadHash(items);

  // Step 3: Check idempotency BEFORE mutating/releasing any existing hold.
  if (idempotencyKey) {
    const replay = await handleIdempotencyLookup(
      db,
      params.sessionHash,
      idempotencyKey,
      payloadHash,
      nowMs,
    );
    if (replay) return replay;
  }

  // Step 4: Load drops, requested variants, and active IP hold count.
  const variantIds = items.map((i) => i.variantId);
  const placeholders = variantIds.map(() => '?').join(', ');

  const [dropsRes, variantsRes, ipHoldsRow] = await db.batch([
    db.prepare(
      'SELECT id, opens_at, closes_at, closed_early_at, sales_enabled, max_items_per_order, hold_minutes FROM drops ORDER BY opens_at DESC LIMIT 10',
    ),
    db
      .prepare(
        `SELECT v.id, v.sku, v.product_id, p.drop_id, v.label, v.price_minor, v.edition_size, v.stock_adjustment, v.sold, v.reserved, v.max_per_order, v.parcel_size, v.weight_g, v.is_active
         FROM variants v
         JOIN products p ON p.id = v.product_id
         WHERE v.id IN (${placeholders})`,
      )
      .bind(...variantIds),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM reservations
         WHERE ip_hash = ? AND session_hash != ? AND status = 'active' AND expires_at > ?`,
      )
      .bind(params.ipHash, params.sessionHash, nowMs),
  ]);

  const dropRows = ((dropsRes.results ?? []) as unknown as DropRow[]).map((row) => ({
    ...row,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    closedEarlyAt: row.closed_early_at,
    salesEnabled: row.sales_enabled === 1,
    isArchived: false,
  }));
  const currentDrop = selectCurrentDrop(dropRows, nowMs);

  const dropCheck = getDropState(currentDrop, nowMs, { available: 1, reserved: 0 });
  if (!currentDrop || dropCheck.state !== 'live') {
    throw new ApiError('DROP_NOT_LIVE', 'Sprzedaż nie jest obecnie otwarta.', 409, {
      state: dropCheck.state,
      serverNow: nowMs,
    });
  }

  const activeIpHolds = Number((ipHoldsRow.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
  if (activeIpHolds >= MAX_ACTIVE_HOLDS_PER_IP) {
    throw new ApiError(
      'RATE_LIMITED',
      'Osiągnięto limit aktywnych rezerwacji dla tego adresu.',
      429,
    );
  }

  const variantMap = new Map(
    ((variantsRes.results ?? []) as unknown as VariantRow[]).map((v) => [v.id, v]),
  );

  let totalQty = 0;
  let serverSubtotalMinor = 0;
  const resolvedItems: Array<{ variant: VariantRow; qty: number }> = [];

  for (const item of items) {
    const variant = variantMap.get(item.variantId);
    if (!variant || variant.is_active !== 1 || variant.drop_id !== currentDrop.id) {
      throw new ApiError(
        'VALIDATION_FAILED',
        'Wybrany wariant nie jest dostępny w tym dropie.',
        400,
        {
          variantId: item.variantId,
        },
      );
    }
    if (item.qty > variant.max_per_order) {
      throw new ApiError(
        'VALIDATION_FAILED',
        `Przekroczono limit sztuk na zamówienie dla ${variant.sku}.`,
        400,
        { variantId: variant.id, maxPerOrder: variant.max_per_order },
      );
    }
    totalQty += item.qty;
    serverSubtotalMinor += variant.price_minor * item.qty;
    resolvedItems.push({ variant, qty: item.qty });
  }

  if (totalQty > currentDrop.max_items_per_order) {
    throw new ApiError(
      'VALIDATION_FAILED',
      `Maksymalna liczba sztuk w jednym zamówieniu to ${currentDrop.max_items_per_order}.`,
      400,
      { maxItemsPerOrder: currentDrop.max_items_per_order },
    );
  }

  // Step 5: Price drift protection.
  if (expectedTotalMinor !== undefined && expectedTotalMinor !== serverSubtotalMinor) {
    throw new ApiError(
      'PRICE_CHANGED',
      'Ceny w koszyku uległy zmianie. Sprawdź aktualne kwoty.',
      409,
      {
        serverNow: nowMs,
        serverTotalMinor: serverSubtotalMinor,
        items: resolvedItems.map(({ variant, qty }) => ({
          variantId: variant.id,
          unitPriceMinor: variant.price_minor,
          qty,
          lineTotalMinor: variant.price_minor * qty,
        })),
      },
    );
  }

  // Step 6: Execute single atomic D1 batch.
  const reservationId = generateUlid(nowMs);
  const expiresAt = nowMs + currentDrop.hold_minutes * 60_000;

  const batch: D1PreparedStatement[] = [
    ...buildExpireExpiredStatements(db, nowMs),
    ...buildReleaseSessionHoldStatements(db, params.sessionHash, nowMs),
    db
      .prepare(
        `INSERT INTO reservations (id, session_hash, ip_hash, idempotency_key, payload_hash, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .bind(
        reservationId,
        params.sessionHash,
        params.ipHash,
        idempotencyKey,
        payloadHash,
        nowMs,
        expiresAt,
      ),
  ];

  const updateIndices: number[] = [];
  for (const { variant, qty } of resolvedItems) {
    batch.push(
      db
        .prepare(
          'INSERT INTO reservation_items (reservation_id, variant_id, qty, unit_price_minor) VALUES (?, ?, ?, ?)',
        )
        .bind(reservationId, variant.id, qty, variant.price_minor),
    );
    updateIndices.push(batch.length);
    batch.push(
      db
        .prepare(
          `UPDATE variants
           SET reserved = reserved + ?
           WHERE id = ?
             AND is_active = 1
             AND product_id IN (SELECT id FROM products WHERE drop_id = ?)`,
        )
        .bind(qty, variant.id, currentDrop.id),
    );
  }

  let results: D1Result[];
  try {
    results = await db.batch(batch);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('CHECK constraint failed')) {
      const availability = await readAvailabilitySummary(db, variantIds);
      throw new ApiError(
        'INSUFFICIENT_STOCK',
        'Brak wystarczającej liczby dostępnych sztuk.',
        409,
        { availability, serverNow: nowMs },
      );
    }
    if (message.includes('UNIQUE constraint failed') && idempotencyKey) {
      const replay = await handleIdempotencyLookup(
        db,
        params.sessionHash,
        idempotencyKey,
        payloadHash,
        nowMs,
      );
      if (replay) return replay;
    }
    throw error;
  }

  // Step 8: Verify every variant UPDATE modified exactly 1 row (handles concurrent deactivation race).
  const allUpdated = updateIndices.every((idx) => Number(results[idx]?.meta?.changes ?? 0) === 1);
  if (!allUpdated) {
    await releaseSessionHold(db, params.sessionHash, nowMs);
    const availability = await readAvailabilitySummary(db, variantIds);
    throw new ApiError(
      'INSUFFICIENT_STOCK',
      'Jeden z wybranych wariantów został właśnie wyłączony.',
      409,
      { availability, serverNow: nowMs },
    );
  }

  const reservationView = buildReservationView(
    {
      id: reservationId,
      session_hash: params.sessionHash,
      payload_hash: payloadHash,
      status: 'active',
      created_at: nowMs,
      expires_at: expiresAt,
    },
    resolvedItems.map(({ variant, qty }) => ({
      variant_id: variant.id,
      qty,
      unit_price_minor: variant.price_minor,
      parcel_size: variant.parcel_size,
      weight_g: variant.weight_g,
    })),
    nowMs,
  );

  return {
    reservation: reservationView,
    serverNow: nowMs,
    idempotentReplay: false,
  };
}

/**
 * Admin stock adjustment with mandatory reason and audit row (guarded by DB CHECK constraints).
 */
export async function adjustVariantStock(
  db: D1Database,
  params: {
    variantId: string;
    delta: number;
    reason: string;
    actor: string;
    nowMs?: number;
  },
): Promise<{ stockAdjustment: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const reason = params.reason.trim();
  if (!Number.isInteger(params.delta) || params.delta === 0) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Korekta stanu musi być niezerową liczbą całkowitą.',
      400,
    );
  }
  if (reason.length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'Wymagany jest powód korekty stanu.', 400);
  }

  const existing = await db
    .prepare('SELECT id, stock_adjustment FROM variants WHERE id = ?')
    .bind(params.variantId)
    .first<{ id: string; stock_adjustment: number }>();

  if (!existing) {
    throw new ApiError('NOT_FOUND', 'Nie znaleziono wariantu.', 404);
  }

  try {
    await db.batch([
      db
        .prepare('UPDATE variants SET stock_adjustment = stock_adjustment + ? WHERE id = ?')
        .bind(params.delta, params.variantId),
      db
        .prepare(
          `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
           VALUES (?, ?, ?, 'variant.stock_adjustment', 'variant', ?, ?, ?)`,
        )
        .bind(
          generateUlid(nowMs),
          nowMs,
          params.actor,
          params.variantId,
          JSON.stringify({ stock_adjustment: existing.stock_adjustment }),
          JSON.stringify({ stock_adjustment: existing.stock_adjustment + params.delta, reason }),
        ),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('CHECK constraint failed')) {
      throw new ApiError(
        'VALIDATION_FAILED',
        'Korekta spowodowałaby spadek stanu poniżej sumy sprzedanych i zarezerwowanych sztuk.',
        409,
      );
    }
    throw error;
  }

  return { stockAdjustment: existing.stock_adjustment + params.delta };
}

/**
 * Verifies inventory invariants I1, I2, I3, I4 against D1.
 */
export async function checkInventoryInvariants(
  db: D1Database,
): Promise<{ ok: boolean; violations: string[] }> {
  const violations: string[] = [];

  const [i1Res, i2Res, i3Res, i4Res] = await db.batch([
    db.prepare(
      'SELECT id, sku FROM variants WHERE sold < 0 OR reserved < 0 OR edition_size + stock_adjustment < 0',
    ),
    db.prepare(
      'SELECT id, sku FROM variants WHERE sold + reserved > edition_size + stock_adjustment',
    ),
    db.prepare(
      `SELECT v.id, v.sku, v.reserved,
              COALESCE((
                SELECT SUM(ri.qty)
                FROM reservation_items ri
                JOIN reservations r ON r.id = ri.reservation_id
                WHERE ri.variant_id = v.id AND r.status = 'active'
              ), 0) AS active_sum
       FROM variants v
       WHERE v.reserved != COALESCE((
         SELECT SUM(ri.qty)
         FROM reservation_items ri
         JOIN reservations r ON r.id = ri.reservation_id
         WHERE ri.variant_id = v.id AND r.status = 'active'
       ), 0)`,
    ),
    db.prepare(
      `SELECT v.id, v.sku, v.sold,
              COALESCE((
                SELECT SUM(oi.qty)
                FROM order_items oi
                JOIN orders o ON o.id = oi.order_id
                WHERE oi.variant_id = v.id
                  AND o.status IN ('paid', 'packed', 'shipped', 'delivered')
              ), 0) AS sold_sum
       FROM variants v
       WHERE v.sold != COALESCE((
         SELECT SUM(oi.qty)
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE oi.variant_id = v.id
           AND o.status IN ('paid', 'packed', 'shipped', 'delivered')
       ), 0)`,
    ),
  ]);

  for (const row of (i1Res.results ?? []) as Array<{ sku: string }>) {
    violations.push(`I1 violation on SKU ${row.sku}`);
  }
  for (const row of (i2Res.results ?? []) as Array<{ sku: string }>) {
    violations.push(`I2 violation on SKU ${row.sku}`);
  }
  for (const row of (i3Res.results ?? []) as Array<{
    sku: string;
    reserved: number;
    active_sum: number;
  }>) {
    violations.push(
      `I3 violation on SKU ${row.sku}: reserved=${row.reserved} != active_sum=${row.active_sum}`,
    );
  }
  for (const row of (i4Res.results ?? []) as Array<{
    sku: string;
    sold: number;
    sold_sum: number;
  }>) {
    violations.push(`I4 violation on SKU ${row.sku}: sold=${row.sold} != sold_sum=${row.sold_sum}`);
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Atomically converts an active hold into a paid order (`reserved -= qty`, `sold += qty`).
 * Guarded by `r.status = 'active'`; callers pass audit/payment/outbox statements in `postStatements`.
 */
export async function convertHoldToPaidOrder(
  db: D1Database,
  params: {
    reservationId: string;
    orderId: string;
    paidAt: number;
    postStatements: D1PreparedStatement[];
  },
): Promise<{ converted: boolean }> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE variants
         SET sold = sold + (
               SELECT ri.qty FROM reservation_items ri
               JOIN reservations r ON r.id = ri.reservation_id
               WHERE ri.reservation_id = ? AND ri.variant_id = variants.id AND r.status = 'active'
             ),
             reserved = reserved - (
               SELECT ri.qty FROM reservation_items ri
               JOIN reservations r ON r.id = ri.reservation_id
               WHERE ri.reservation_id = ? AND ri.variant_id = variants.id AND r.status = 'active'
             )
         WHERE id IN (
           SELECT ri.variant_id FROM reservation_items ri
           JOIN reservations r ON r.id = ri.reservation_id
           WHERE ri.reservation_id = ? AND r.status = 'active'
         )`,
      )
      .bind(params.reservationId, params.reservationId, params.reservationId),
    db
      .prepare(
        `UPDATE orders
         SET status = 'paid', paid_at = ?
         WHERE id = ?
           AND status = 'pending_payment'
           AND EXISTS (SELECT 1 FROM reservations WHERE id = ? AND status = 'active')`,
      )
      .bind(params.paidAt, params.orderId, params.reservationId),
    db
      .prepare("UPDATE reservations SET status = 'converted' WHERE id = ? AND status = 'active'")
      .bind(params.reservationId),
    ...params.postStatements,
  ]);

  const converted = Number(results[2]?.meta?.changes ?? 0) === 1;
  return { converted };
}

/**
 * Attempts to re-acquire stock for a late payment after hold expiry (`sold += qty`, guarded by DB CHECK).
 */
export async function reacquireStockForLatePayment(
  db: D1Database,
  params: {
    orderId: string;
    items: Array<{ variantId: string; qty: number }>;
    paidAt: number;
    postStatements: D1PreparedStatement[];
  },
): Promise<{ acquired: boolean }> {
  const stockStmts = params.items.map((item) =>
    db
      .prepare(
        `UPDATE variants
         SET sold = sold + ?
         WHERE id = ?
           AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('expired', 'pending_payment'))`,
      )
      .bind(item.qty, item.variantId, params.orderId),
  );

  try {
    const results = await db.batch([
      ...stockStmts,
      db
        .prepare(
          `UPDATE orders
           SET status = 'paid', paid_at = ?
           WHERE id = ? AND status IN ('expired', 'pending_payment')`,
        )
        .bind(params.paidAt, params.orderId),
      ...params.postStatements,
    ]);
    const orderIdx = stockStmts.length;
    return { acquired: Number(results[orderIdx]?.meta?.changes ?? 0) === 1 };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('CHECK constraint failed')) {
      return { acquired: false };
    }
    throw error;
  }
}

/**
 * Cancels a paid/packed order atomically (`sold -= qty`, and `stock_adjustment -= qty` when damaged/non-restocked).
 */
export async function cancelPaidOrderWithStock(
  db: D1Database,
  params: {
    orderId: string;
    items: Array<{ variantId: string; qty: number }>;
    restock: boolean;
    cancelledAt: number;
    postStatements: D1PreparedStatement[];
  },
): Promise<{ cancelled: boolean }> {
  const stockStmts = params.items.map((item) =>
    params.restock
      ? db
          .prepare(
            `UPDATE variants
             SET sold = sold - ?
             WHERE id = ?
               AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('paid', 'packed'))`,
          )
          .bind(item.qty, item.variantId, params.orderId)
      : db
          .prepare(
            `UPDATE variants
             SET sold = sold - ?, stock_adjustment = stock_adjustment - ?
             WHERE id = ?
               AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('paid', 'packed'))`,
          )
          .bind(item.qty, item.qty, item.variantId, params.orderId),
  );

  const results = await db.batch([
    ...stockStmts,
    db
      .prepare(
        `UPDATE orders
         SET status = 'cancelled', cancelled_at = ?
         WHERE id = ? AND status IN ('paid', 'packed')`,
      )
      .bind(params.cancelledAt, params.orderId),
    ...params.postStatements,
  ]);
  const orderIdx = stockStmts.length;
  return { cancelled: Number(results[orderIdx]?.meta?.changes ?? 0) === 1 };
}

/**
 * Extends an active, unexpired reservation hold at most once (`extended_at IS NULL`)
 * so an external hosted checkout session does not race the minute sweeper.
 */
export async function extendReservationHoldOnce(
  db: D1Database,
  params: {
    reservationId: string;
    minExpiresAt: number;
    nowMs?: number;
  },
): Promise<{ extended: boolean }> {
  const nowMs = params.nowMs ?? Date.now();
  const res = await db
    .prepare(
      `UPDATE reservations
       SET expires_at = CASE WHEN expires_at < ? THEN ? ELSE expires_at END,
           extended_at = ?
       WHERE id = ?
         AND status = 'active'
         AND expires_at > ?
         AND extended_at IS NULL`,
    )
    .bind(params.minExpiresAt, params.minExpiresAt, nowMs, params.reservationId, nowMs)
    .run();

  return { extended: Number(res.meta?.changes ?? 0) === 1 };
}
