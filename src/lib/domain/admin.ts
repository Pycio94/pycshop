import { formatCarrierCopyText, parseShippingData } from '../adapters/shipping/inpost';
import { ApiError } from '../http/error-format';
import { getDropState, selectCurrentDrop, type DropState } from './drop-state';
import { generateUlid } from './inventory';
import { resolveEffectiveParcelSize, type ParcelSize } from './shipping';
import { enqueueScheduledDropAlerts } from './waitlist';

export const RESEND_FREE_DAILY_CAP = 100;
export const WAITLIST_CAP_WARN_RATIO = 0.8;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'throwaway.email',
]);

export interface OrderFlagInput {
  email: string;
  phone: string;
  shippingData: string;
}

/**
 * Flags suspicious patterns on orders for manual owner review (SPEC.md §5.4).
 * Never auto-blocks or profiles buyers.
 */
export function detectSuspiciousOrderFlags(
  order: OrderFlagInput,
  allOrders: readonly OrderFlagInput[],
): string[] {
  const flags: string[] = [];

  const emailLower = order.email.trim().toLowerCase();
  const domain = emailLower.includes('@') ? emailLower.split('@')[1] : '';
  if (domain && DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    flags.push('disposable_email');
  }

  const normalizedPhone = order.phone.replace(/[\s-]/g, '');
  if (normalizedPhone) {
    const phoneCount = allOrders.filter(
      (other) => other.phone.replace(/[\s-]/g, '') === normalizedPhone,
    ).length;
    if (phoneCount >= 3) {
      flags.push('repeated_phone');
    }
  }

  const normalizedShipping = order.shippingData.trim().toLowerCase();
  if (normalizedShipping) {
    const shippingCount = allOrders.filter(
      (other) => other.shippingData.trim().toLowerCase() === normalizedShipping,
    ).length;
    if (shippingCount >= 3) {
      flags.push('repeated_shipping');
    }
  }

  return flags;
}

/**
 * RFC 4180 CSV cell escaping with spreadsheet formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export interface AdminDropSummary {
  id: string;
  slug: string;
  title: string;
  opensAt: number;
  closesAt: number | null;
  closedEarlyAt: number | null;
  announceAt: number | null;
  announcedAt: number | null;
  salesEnabled: boolean;
  state: DropState;
  onlyHeld: boolean;
}

export interface AdminDashboardData {
  serverNow: number;
  currentDrop: AdminDropSummary | null;
  stock: {
    totalEdition: number;
    totalSold: number;
    totalReserved: number;
    totalAvailable: number;
  };
  activeHolds: number;
  orders: {
    total: number;
    paidOrLater: number;
    pendingPayment: number;
    refundRequired: number;
    suspiciousCount: number;
  };
  waitlist: {
    confirmed: number;
    pending: number;
    unsubscribed: number;
    dailyCap: number;
    capWarning: boolean;
  };
  outbox: {
    pending: number;
    deadLetter: number;
  };
}

interface DropDbRow {
  id: string;
  slug: string;
  title: string;
  opens_at: number;
  closes_at: number | null;
  closed_early_at: number | null;
  announce_at: number | null;
  announced_at: number | null;
  sales_enabled: number;
}

interface StockRow {
  id: string;
  sku: string;
  product_id: string;
  product_title: string;
  drop_id: string;
  label: string;
  price_minor: number;
  edition_size: number;
  stock_adjustment: number;
  sold: number;
  reserved: number;
  is_active: number;
}

export interface AdminStockVariant {
  id: string;
  sku: string;
  productId: string;
  productTitle: string;
  dropId: string;
  label: string;
  priceMinor: number;
  editionSize: number;
  stockAdjustment: number;
  sold: number;
  reserved: number;
  available: number;
  isActive: boolean;
}

export interface AdminOrderListItem {
  id: string;
  publicNumber: string;
  status: string;
  email: string;
  fullName: string;
  phone: string;
  shippingMethod: string;
  shippingData: string;
  totalMinor: number;
  createdAt: number;
  paidAt: number | null;
  trackingNumber: string | null;
  suspiciousFlags: string[];
}

export interface AdminAuditRow {
  id: string;
  at: number;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  before: string | null;
  after: string | null;
}

/**
 * Loads aggregated operational metrics for `/admin` dashboard.
 */
export async function getAdminDashboardData(
  db: D1Database,
  nowMs = Date.now(),
): Promise<AdminDashboardData> {
  const [dropsRes, stockAggRes, holdsRes, ordersRes, waitlistRes, outboxRes] = await db.batch([
    db.prepare(
      `SELECT id, slug, title, opens_at, closes_at, closed_early_at, announce_at, announced_at, sales_enabled
       FROM drops
       ORDER BY opens_at DESC
       LIMIT 10`,
    ),
    db.prepare(
      `SELECT COALESCE(SUM(edition_size + stock_adjustment), 0) AS total_edition,
              COALESCE(SUM(sold), 0) AS total_sold,
              COALESCE(SUM(reserved), 0) AS total_reserved
       FROM variants
       WHERE is_active = 1`,
    ),
    db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM reservations WHERE status = 'active' AND expires_at > ?",
      )
      .bind(nowMs),
    db.prepare(
      `SELECT status, email, phone, shipping_data
       FROM orders
       ORDER BY created_at DESC
       LIMIT 200`,
    ),
    db.prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM waitlist_subscribers
       GROUP BY status`,
    ),
    db.prepare(
      `SELECT status, COUNT(*) AS cnt
       FROM email_outbox
       WHERE status IN ('pending', 'dead_letter')
       GROUP BY status`,
    ),
  ]);

  const rawDrops = (dropsRes.results ?? []) as unknown as DropDbRow[];
  const mappedDrops = rawDrops.map((row) => ({
    ...row,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    closedEarlyAt: row.closed_early_at,
    salesEnabled: row.sales_enabled === 1,
    isArchived: false,
  }));
  const selected = selectCurrentDrop(mappedDrops, nowMs);

  const stockAgg = (stockAggRes.results?.[0] as
    { total_edition?: number; total_sold?: number; total_reserved?: number } | undefined) ?? {
    total_edition: 0,
    total_sold: 0,
    total_reserved: 0,
  };
  const totalEdition = Number(stockAgg.total_edition ?? 0);
  const totalSold = Number(stockAgg.total_sold ?? 0);
  const totalReserved = Number(stockAgg.total_reserved ?? 0);
  const totalAvailable = Math.max(0, totalEdition - totalSold - totalReserved);

  const dropState = getDropState(selected, nowMs, {
    available: totalAvailable,
    reserved: totalReserved,
  });

  const activeHolds = Number((holdsRes.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);

  const orderRows = (ordersRes.results ?? []) as Array<{
    status: string;
    email: string;
    phone: string;
    shipping_data: string;
  }>;
  const flagInputs = orderRows.map((o) => ({
    email: o.email,
    phone: o.phone,
    shippingData: o.shipping_data,
  }));
  const suspiciousCount = flagInputs.filter(
    (item) => detectSuspiciousOrderFlags(item, flagInputs).length > 0,
  ).length;

  let paidOrLater = 0;
  let pendingPayment = 0;
  let refundRequired = 0;
  for (const row of orderRows) {
    if (['paid', 'packed', 'shipped', 'delivered'].includes(row.status)) paidOrLater += 1;
    if (row.status === 'pending_payment') pendingPayment += 1;
    if (row.status === 'refund_required') refundRequired += 1;
  }

  let confirmed = 0;
  let pending = 0;
  let unsubscribed = 0;
  for (const row of (waitlistRes.results ?? []) as Array<{ status: string; cnt: number }>) {
    if (row.status === 'confirmed') confirmed = Number(row.cnt);
    if (row.status === 'pending') pending = Number(row.cnt);
    if (row.status === 'unsubscribed') unsubscribed = Number(row.cnt);
  }

  let outboxPending = 0;
  let outboxDeadLetter = 0;
  for (const row of (outboxRes.results ?? []) as Array<{ status: string; cnt: number }>) {
    if (row.status === 'pending') outboxPending = Number(row.cnt);
    if (row.status === 'dead_letter') outboxDeadLetter = Number(row.cnt);
  }

  return {
    serverNow: nowMs,
    currentDrop: selected
      ? {
          id: selected.id,
          slug: selected.slug,
          title: selected.title,
          opensAt: selected.opens_at,
          closesAt: selected.closes_at,
          closedEarlyAt: selected.closed_early_at,
          announceAt: selected.announce_at,
          announcedAt: selected.announced_at,
          salesEnabled: selected.sales_enabled === 1,
          state: dropState.state,
          onlyHeld: dropState.onlyHeld,
        }
      : null,
    stock: { totalEdition, totalSold, totalReserved, totalAvailable },
    activeHolds,
    orders: {
      total: orderRows.length,
      paidOrLater,
      pendingPayment,
      refundRequired,
      suspiciousCount,
    },
    waitlist: {
      confirmed,
      pending,
      unsubscribed,
      dailyCap: RESEND_FREE_DAILY_CAP,
      capWarning: confirmed >= Math.floor(RESEND_FREE_DAILY_CAP * WAITLIST_CAP_WARN_RATIO),
    },
    outbox: {
      pending: outboxPending,
      deadLetter: outboxDeadLetter,
    },
  };
}

/**
 * Lists orders with computed suspicious-pattern flags.
 */
export async function listAdminOrders(
  db: D1Database,
  options: { status?: string; limit?: number } = {},
): Promise<AdminOrderListItem[]> {
  const limit = Math.min(options.limit ?? 100, 200);
  const res = options.status
    ? await db
        .prepare(
          `SELECT id, public_number, status, email, full_name, phone, shipping_method, shipping_data, total_minor, created_at, paid_at, tracking_number
           FROM orders
           WHERE status = ?
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .bind(options.status, limit)
        .all()
    : await db
        .prepare(
          `SELECT id, public_number, status, email, full_name, phone, shipping_method, shipping_data, total_minor, created_at, paid_at, tracking_number
           FROM orders
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .bind(limit)
        .all();

  const rows = (res.results ?? []) as Array<{
    id: string;
    public_number: string;
    status: string;
    email: string;
    full_name: string;
    phone: string;
    shipping_method: string;
    shipping_data: string;
    total_minor: number;
    created_at: number;
    paid_at: number | null;
    tracking_number: string | null;
  }>;

  const flagInputs = rows.map((r) => ({
    email: r.email,
    phone: r.phone,
    shippingData: r.shipping_data,
  }));

  return rows.map((r, idx) => ({
    id: r.id,
    publicNumber: r.public_number,
    status: r.status,
    email: r.email,
    fullName: r.full_name,
    phone: r.phone,
    shippingMethod: r.shipping_method,
    shippingData: r.shipping_data,
    totalMinor: r.total_minor,
    createdAt: r.created_at,
    paidAt: r.paid_at,
    trackingNumber: r.tracking_number,
    suspiciousFlags: detectSuspiciousOrderFlags(flagInputs[idx], flagInputs),
  }));
}

/**
 * Loads one order with line items and audit log history.
 */
export async function getAdminOrderDetail(db: D1Database, orderId: string) {
  const row = await db
    .prepare(
      `SELECT id, public_number, status, reservation_id, email, full_name, phone, shipping_method, shipping_data, billing_data, subtotal_minor, shipping_minor, total_minor, currency, tracking_number, created_at, paid_at, shipped_at, cancelled_at, notes
       FROM orders
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(orderId)
    .first<{
      id: string;
      public_number: string;
      status: string;
      reservation_id: string;
      email: string;
      full_name: string;
      phone: string;
      shipping_method: string;
      shipping_data: string;
      billing_data: string | null;
      subtotal_minor: number;
      shipping_minor: number;
      total_minor: number;
      currency: string;
      tracking_number: string | null;
      created_at: number;
      paid_at: number | null;
      shipped_at: number | null;
      cancelled_at: number | null;
      notes: string | null;
    }>();

  if (!row) return null;

  const [itemsRes, auditRes, peersRes] = await db.batch([
    db
      .prepare(
        `SELECT oi.variant_id, oi.sku, oi.title_snapshot, oi.label_snapshot, oi.unit_price_minor, oi.qty,
                v.parcel_size, v.weight_g
         FROM order_items oi
         LEFT JOIN variants v ON v.id = oi.variant_id
         WHERE oi.order_id = ?
         ORDER BY oi.sku ASC`,
      )
      .bind(orderId),
    db
      .prepare(
        `SELECT id, at, actor, action, entity_type, entity_id, before, after
         FROM audit_log
         WHERE entity_type = 'order' AND entity_id = ?
         ORDER BY at DESC
         LIMIT 50`,
      )
      .bind(orderId),
    db.prepare('SELECT email, phone, shipping_data FROM orders ORDER BY created_at DESC LIMIT 200'),
  ]);

  const peers = (
    (peersRes.results ?? []) as Array<{
      email: string;
      phone: string;
      shipping_data: string;
    }>
  ).map((p) => ({ email: p.email, phone: p.phone, shippingData: p.shipping_data }));

  const items = (itemsRes.results ?? []) as Array<{
    variant_id: string;
    sku: string;
    title_snapshot: string;
    label_snapshot: string;
    unit_price_minor: number;
    qty: number;
    parcel_size: ParcelSize | null;
    weight_g: number | null;
  }>;

  const effectiveParcelSize = resolveEffectiveParcelSize(
    items.map((item) => ({
      parcelSize: item.parcel_size ?? 'A',
      weightG: item.weight_g,
      qty: item.qty,
    })),
  );
  const totalWeightG = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.weight_g ?? 0)) * item.qty,
    0,
  );
  const parsedShipping = parseShippingData(row.shipping_method, row.shipping_data);
  const carrierCopyText = formatCarrierCopyText({
    publicNumber: row.public_number,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    shippingMethod: row.shipping_method,
    shippingData: row.shipping_data,
    effectiveParcelSize,
    totalWeightG,
    items,
  });

  return {
    id: row.id,
    publicNumber: row.public_number,
    status: row.status,
    reservationId: row.reservation_id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    shippingMethod: row.shipping_method,
    shippingData: row.shipping_data,
    parsedShipping,
    effectiveParcelSize,
    totalWeightG,
    carrierCopyText,
    billingData: row.billing_data,
    subtotalMinor: row.subtotal_minor,
    shippingMinor: row.shipping_minor,
    totalMinor: row.total_minor,
    currency: row.currency,
    trackingNumber: row.tracking_number,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    shippedAt: row.shipped_at,
    cancelledAt: row.cancelled_at,
    notes: row.notes,
    suspiciousFlags: detectSuspiciousOrderFlags(
      { email: row.email, phone: row.phone, shippingData: row.shipping_data },
      peers,
    ),
    items,
    audit: mapAuditRows(auditRes.results ?? []),
  };
}

/**
 * Lists all drops and variants for `/admin/stock`.
 */
export async function listAdminStock(db: D1Database, nowMs = Date.now()) {
  const [dropsRes, variantsRes] = await db.batch([
    db.prepare(
      `SELECT id, slug, title, opens_at, closes_at, closed_early_at, announce_at, announced_at, sales_enabled
       FROM drops
       ORDER BY opens_at DESC
       LIMIT 10`,
    ),
    db.prepare(
      `SELECT v.id, v.sku, v.product_id, p.title AS product_title, p.drop_id, v.label, v.price_minor, v.edition_size, v.stock_adjustment, v.sold, v.reserved, v.is_active
       FROM variants v
       JOIN products p ON p.id = v.product_id
       ORDER BY p.position ASC, v.sku ASC`,
    ),
  ]);

  const rawDrops = (dropsRes.results ?? []) as unknown as DropDbRow[];
  const variants: AdminStockVariant[] = ((variantsRes.results ?? []) as unknown as StockRow[]).map(
    (v) => ({
      id: v.id,
      sku: v.sku,
      productId: v.product_id,
      productTitle: v.product_title,
      dropId: v.drop_id,
      label: v.label,
      priceMinor: v.price_minor,
      editionSize: v.edition_size,
      stockAdjustment: v.stock_adjustment,
      sold: v.sold,
      reserved: v.reserved,
      available: Math.max(0, v.edition_size + v.stock_adjustment - v.sold - v.reserved),
      isActive: v.is_active === 1,
    }),
  );

  const drops = rawDrops.map((d) => {
    const dropVariants = variants.filter((v) => v.dropId === d.id && v.isActive);
    const avail = dropVariants.reduce((sum, v) => sum + v.available, 0);
    const res = dropVariants.reduce((sum, v) => sum + v.reserved, 0);
    const state = getDropState(
      {
        opensAt: d.opens_at,
        closesAt: d.closes_at,
        closedEarlyAt: d.closed_early_at,
        salesEnabled: d.sales_enabled === 1,
        isArchived: false,
      },
      nowMs,
      { available: avail, reserved: res },
    );
    return {
      id: d.id,
      slug: d.slug,
      title: d.title,
      opensAt: d.opens_at,
      closesAt: d.closes_at,
      closedEarlyAt: d.closed_early_at,
      announceAt: d.announce_at,
      announcedAt: d.announced_at,
      salesEnabled: d.sales_enabled === 1,
      state: state.state,
      onlyHeld: state.onlyHeld,
    };
  });

  return { drops, variants };
}

/**
 * Toggles the drop kill switch (`drops.sales_enabled`) with atomic before/after audit log.
 */
export async function toggleDropSalesEnabled(
  db: D1Database,
  params: { dropId: string; salesEnabled: boolean; actor: string; nowMs?: number },
): Promise<{ salesEnabled: boolean }> {
  const nowMs = params.nowMs ?? Date.now();
  const existing = await db
    .prepare('SELECT id, sales_enabled FROM drops WHERE id = ?')
    .bind(params.dropId)
    .first<{ id: string; sales_enabled: number }>();

  if (!existing) {
    throw new ApiError('NOT_FOUND', 'Nie znaleziono dropu.', 404);
  }

  const nextVal = params.salesEnabled ? 1 : 0;
  await db.batch([
    db.prepare('UPDATE drops SET sales_enabled = ? WHERE id = ?').bind(nextVal, params.dropId),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
         VALUES (?, ?, ?, 'drop.sales_toggled', 'drop', ?, ?, ?)`,
      )
      .bind(
        generateUlid(nowMs),
        nowMs,
        params.actor,
        params.dropId,
        JSON.stringify({ sales_enabled: existing.sales_enabled }),
        JSON.stringify({ sales_enabled: nextVal }),
      ),
  ]);

  return { salesEnabled: nextVal === 1 };
}

/**
 * Closes a drop early (`closed_early_at = nowMs`, `sales_enabled = 0`) with mandatory reason & audit log.
 */
export async function closeDropEarly(
  db: D1Database,
  params: { dropId: string; reason: string; actor: string; nowMs?: number },
): Promise<{ closedEarlyAt: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const reason = params.reason.trim();
  if (!reason) {
    throw new ApiError('VALIDATION_FAILED', 'Wymagany jest powód wcześniejszego zamknięcia.', 400);
  }

  const existing = await db
    .prepare('SELECT id, sales_enabled, closed_early_at FROM drops WHERE id = ?')
    .bind(params.dropId)
    .first<{ id: string; sales_enabled: number; closed_early_at: number | null }>();

  if (!existing) {
    throw new ApiError('NOT_FOUND', 'Nie znaleziono dropu.', 404);
  }

  await db.batch([
    db
      .prepare('UPDATE drops SET closed_early_at = ?, sales_enabled = 0 WHERE id = ?')
      .bind(nowMs, params.dropId),
    db
      .prepare(
        `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
         VALUES (?, ?, ?, 'drop.closed_early', 'drop', ?, ?, ?)`,
      )
      .bind(
        generateUlid(nowMs),
        nowMs,
        params.actor,
        params.dropId,
        JSON.stringify({
          sales_enabled: existing.sales_enabled,
          closed_early_at: existing.closed_early_at,
        }),
        JSON.stringify({ sales_enabled: 0, closed_early_at: nowMs, reason }),
      ),
  ]);

  return { closedEarlyAt: nowMs };
}

/**
 * Triggers a GitHub Actions `repository_dispatch` (`sanity-change`) rebuild and writes an audit row.
 */
export async function triggerSiteRebuild(
  db: D1Database,
  params: {
    githubDispatchToken?: string;
    githubRepo: string;
    actor: string;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{ dispatched: true }> {
  if (!params.githubDispatchToken) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Brak skonfigurowanego tokenu GITHUB_DISPATCH_TOKEN do przebudowy strony.',
      400,
    );
  }

  const nowMs = params.nowMs ?? Date.now();
  const fetchFn = params.fetchImpl ?? fetch;
  const response = await fetchFn(`https://api.github.com/repos/${params.githubRepo}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.githubDispatchToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'pycshop-admin',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({ event_type: 'sanity-change' }),
  });

  if (!response.ok) {
    throw new ApiError(
      'INTERNAL',
      `Nie udało się uruchomić przebudowy strony (GitHub HTTP ${response.status}).`,
      502,
    );
  }

  await db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
       VALUES (?, ?, ?, 'site.rebuild_triggered', 'site', ?, NULL, ?)`,
    )
    .bind(
      generateUlid(nowMs),
      nowMs,
      params.actor,
      params.githubRepo,
      JSON.stringify({ event_type: 'sanity-change' }),
    )
    .run();

  return { dispatched: true };
}

/**
 * Returns waitlist counts, daily cap warning, and active drop alert preview.
 */
export async function getAdminWaitlistData(db: D1Database, nowMs = Date.now()) {
  const [countsRes, dropsRes] = await db.batch([
    db.prepare('SELECT status, COUNT(*) AS cnt FROM waitlist_subscribers GROUP BY status'),
    db.prepare(
      `SELECT id, title, opens_at, closes_at, closed_early_at, announce_at, announced_at, sales_enabled
       FROM drops
       ORDER BY opens_at DESC
       LIMIT 5`,
    ),
  ]);

  let confirmed = 0;
  let pending = 0;
  let unsubscribed = 0;
  for (const row of (countsRes.results ?? []) as Array<{ status: string; cnt: number }>) {
    if (row.status === 'confirmed') confirmed = Number(row.cnt);
    if (row.status === 'pending') pending = Number(row.cnt);
    if (row.status === 'unsubscribed') unsubscribed = Number(row.cnt);
  }

  const rawDrops = (dropsRes.results ?? []) as unknown as DropDbRow[];
  const selected = selectCurrentDrop(
    rawDrops.map((d) => ({
      ...d,
      opensAt: d.opens_at,
      closesAt: d.closes_at,
      closedEarlyAt: d.closed_early_at,
      salesEnabled: d.sales_enabled === 1,
      isArchived: false,
    })),
    nowMs,
  );

  return {
    confirmed,
    pending,
    unsubscribed,
    dailyCap: RESEND_FREE_DAILY_CAP,
    capWarning: confirmed >= Math.floor(RESEND_FREE_DAILY_CAP * WAITLIST_CAP_WARN_RATIO),
    currentDrop: selected
      ? {
          id: selected.id,
          title: selected.title,
          announceAt: selected.announce_at,
          announcedAt: selected.announced_at,
        }
      : null,
  };
}

/**
 * Exports waitlist subscribers as formula-safe CSV and records an `audit_log` entry.
 */
export async function exportWaitlistCsv(
  db: D1Database,
  params: { actor: string; nowMs?: number },
): Promise<string> {
  const nowMs = params.nowMs ?? Date.now();
  const res = await db
    .prepare(
      `SELECT id, email_normalized, status, created_at, confirmed_at, source, consent_version
       FROM waitlist_subscribers
       ORDER BY created_at DESC`,
    )
    .all<{
      id: string;
      email_normalized: string;
      status: string;
      created_at: number;
      confirmed_at: number | null;
      source: string | null;
      consent_version: string | null;
    }>();

  const rows = res.results ?? [];
  const header = 'id,email,status,created_at,confirmed_at,source,consent_version';
  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.id),
      escapeCsvCell(r.email_normalized),
      escapeCsvCell(r.status),
      escapeCsvCell(new Date(r.created_at).toISOString()),
      escapeCsvCell(r.confirmed_at ? new Date(r.confirmed_at).toISOString() : ''),
      escapeCsvCell(r.source ?? ''),
      escapeCsvCell(r.consent_version ?? ''),
    ].join(','),
  );

  await db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
       VALUES (?, ?, ?, 'waitlist.csv_exported', 'waitlist', 'all', NULL, ?)`,
    )
    .bind(generateUlid(nowMs), nowMs, params.actor, JSON.stringify({ rowCount: rows.length }))
    .run();

  return [header, ...lines].join('\r\n');
}

/**
 * Manually triggers the drop-opening alert for confirmed subscribers and logs an audit row.
 */
export async function triggerDropAlertNow(
  db: D1Database,
  params: {
    dropId: string;
    siteUrl: string;
    unsubscribeSecret: string;
    actor: string;
    nowMs?: number;
  },
): Promise<{ alertsQueued: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const drop = await db
    .prepare('SELECT id, announce_at, announced_at FROM drops WHERE id = ?')
    .bind(params.dropId)
    .first<{ id: string; announce_at: number | null; announced_at: number | null }>();

  if (!drop) {
    throw new ApiError('NOT_FOUND', 'Nie znaleziono dropu.', 404);
  }
  if (drop.announced_at !== null) {
    throw new ApiError('VALIDATION_FAILED', 'Alert dla tego dropu został już wysłany.', 409);
  }

  await db
    .prepare('UPDATE drops SET announce_at = ? WHERE id = ? AND announced_at IS NULL')
    .bind(nowMs, params.dropId)
    .run();

  const result = await enqueueScheduledDropAlerts(db, {
    siteUrl: params.siteUrl,
    unsubscribeSecret: params.unsubscribeSecret,
    nowMs,
  });

  await db
    .prepare(
      `INSERT INTO audit_log (id, at, actor, action, entity_type, entity_id, before, after)
       VALUES (?, ?, ?, 'waitlist.drop_alert_triggered', 'drop', ?, ?, ?)`,
    )
    .bind(
      generateUlid(nowMs),
      nowMs,
      params.actor,
      params.dropId,
      JSON.stringify({ announce_at: drop.announce_at, announced_at: drop.announced_at }),
      JSON.stringify({ alertsQueued: result.alertsQueued }),
    )
    .run();

  return { alertsQueued: result.alertsQueued };
}

function mapAuditRows(rows: unknown[]): AdminAuditRow[] {
  return (
    rows as Array<{
      id: string;
      at: number;
      actor: string;
      action: string;
      entity_type: string;
      entity_id: string;
      before: string | null;
      after: string | null;
    }>
  ).map((r) => ({
    id: r.id,
    at: r.at,
    actor: r.actor,
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    before: r.before,
    after: r.after,
  }));
}

/**
 * Returns the latest audit log entries (newest first).
 */
export async function listAuditLog(
  db: D1Database,
  options: { limit?: number } = {},
): Promise<AdminAuditRow[]> {
  const limit = Math.min(options.limit ?? 100, 200);
  const res = await db
    .prepare(
      `SELECT id, at, actor, action, entity_type, entity_id, before, after
       FROM audit_log
       ORDER BY at DESC
       LIMIT ?`,
    )
    .bind(limit)
    .all();

  return mapAuditRows(res.results ?? []);
}
