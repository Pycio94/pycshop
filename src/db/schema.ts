import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const drops = sqliteTable(
  'drops',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    opensAt: integer('opens_at').notNull(),
    closesAt: integer('closes_at'),
    announceAt: integer('announce_at'),
    maxItemsPerOrder: integer('max_items_per_order').notNull().default(3),
    holdMinutes: integer('hold_minutes').notNull().default(10),
    catalogVersion: integer('catalog_version').notNull().default(1),
    syncedAt: integer('synced_at').notNull(),
    // Admin-owned columns (never written by catalog sync)
    salesEnabled: integer('sales_enabled').notNull().default(1),
    closedEarlyAt: integer('closed_early_at'),
    // Runtime-owned columns (never written by catalog sync)
    announcedAt: integer('announced_at'),
  },
  (table) => [
    check('drops_max_items_ck', sql`${table.maxItemsPerOrder} >= 1`),
    check('drops_hold_minutes_ck', sql`${table.holdMinutes} >= 1 AND ${table.holdMinutes} <= 60`),
    check('drops_sales_enabled_ck', sql`${table.salesEnabled} IN (0, 1)`),
    check(
      'drops_window_ck',
      sql`${table.closesAt} IS NULL OR ${table.closesAt} > ${table.opensAt}`,
    ),
  ],
);

export const products = sqliteTable(
  'products',
  {
    id: text('id').primaryKey(),
    dropId: text('drop_id')
      .notNull()
      .references(() => drops.id),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    position: integer('position').notNull().default(1),
  },
  (table) => [index('products_drop_idx').on(table.dropId, table.position)],
);

export const variants = sqliteTable(
  'variants',
  {
    id: text('id').primaryKey(),
    sku: text('sku').notNull().unique(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    label: text('label').notNull(),
    priceMinor: integer('price_minor').notNull(),
    editionSize: integer('edition_size').notNull(),
    // Admin-owned column (never written by catalog sync)
    stockAdjustment: integer('stock_adjustment').notNull().default(0),
    // Runtime-owned columns (only src/lib/domain/inventory.ts mutates these)
    sold: integer('sold').notNull().default(0),
    reserved: integer('reserved').notNull().default(0),
    maxPerOrder: integer('max_per_order').notNull().default(1),
    parcelSize: text('parcel_size').notNull().default('A'),
    weightG: integer('weight_g'),
    isActive: integer('is_active').notNull().default(1),
  },
  (table) => [
    index('variants_product_idx').on(table.productId),
    check('variants_price_minor_ck', sql`${table.priceMinor} > 0`),
    check('variants_edition_size_ck', sql`${table.editionSize} >= 0`),
    check('variants_sold_ck', sql`${table.sold} >= 0`),
    check('variants_reserved_ck', sql`${table.reserved} >= 0`),
    check('variants_max_per_order_ck', sql`${table.maxPerOrder} >= 1`),
    check('variants_parcel_size_ck', sql`${table.parcelSize} IN ('XS', 'A', 'B', 'C')`),
    check('variants_weight_g_ck', sql`${table.weightG} IS NULL OR ${table.weightG} > 0`),
    check('variants_is_active_ck', sql`${table.isActive} IN (0, 1)`),
    check('variants_effective_total_ck', sql`${table.editionSize} + ${table.stockAdjustment} >= 0`),
    check(
      'variants_no_oversell_ck',
      sql`${table.sold} + ${table.reserved} <= ${table.editionSize} + ${table.stockAdjustment}`,
    ),
  ],
);

export const reservations = sqliteTable(
  'reservations',
  {
    id: text('id').primaryKey(),
    sessionHash: text('session_hash').notNull(),
    ipHash: text('ip_hash'),
    idempotencyKey: text('idempotency_key'),
    payloadHash: text('payload_hash'),
    status: text('status').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    extendedAt: integer('extended_at'),
  },
  (table) => [
    uniqueIndex('reservations_session_idempotency_uq').on(table.sessionHash, table.idempotencyKey),
    index('reservations_due').on(table.status, table.expiresAt),
    index('reservations_session').on(table.sessionHash, table.status),
    index('reservations_ip').on(table.ipHash, table.createdAt),
    check(
      'reservations_status_ck',
      sql`${table.status} IN ('active', 'converted', 'released', 'expired')`,
    ),
  ],
);

export const reservationItems = sqliteTable(
  'reservation_items',
  {
    reservationId: text('reservation_id')
      .notNull()
      .references(() => reservations.id),
    variantId: text('variant_id')
      .notNull()
      .references(() => variants.id),
    qty: integer('qty').notNull(),
    unitPriceMinor: integer('unit_price_minor').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.reservationId, table.variantId] }),
    check('reservation_items_qty_ck', sql`${table.qty} >= 1`),
    check('reservation_items_price_ck', sql`${table.unitPriceMinor} > 0`),
  ],
);

export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    publicNumber: text('public_number').notNull().unique(),
    status: text('status').notNull(),
    reservationId: text('reservation_id')
      .notNull()
      .unique()
      .references(() => reservations.id),
    email: text('email').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull(),
    shippingMethod: text('shipping_method').notNull(),
    shippingData: text('shipping_data').notNull(),
    billingData: text('billing_data'),
    subtotalMinor: integer('subtotal_minor').notNull(),
    shippingMinor: integer('shipping_minor').notNull(),
    totalMinor: integer('total_minor').notNull(),
    currency: text('currency').notNull().default('PLN'),
    accessTokenHash: text('access_token_hash').notNull(),
    trackingNumber: text('tracking_number'),
    createdAt: integer('created_at').notNull(),
    paidAt: integer('paid_at'),
    shippedAt: integer('shipped_at'),
    cancelledAt: integer('cancelled_at'),
    notes: text('notes'),
    consentVersion: text('consent_version'),
  },
  (table) => [
    index('orders_status_idx').on(table.status, table.createdAt),
    check(
      'orders_status_ck',
      sql`${table.status} IN ('pending_payment', 'paid', 'packed', 'shipped', 'delivered', 'cancelled', 'expired', 'refund_required', 'refunded')`,
    ),
    check('orders_subtotal_ck', sql`${table.subtotalMinor} >= 0`),
    check('orders_shipping_ck', sql`${table.shippingMinor} >= 0`),
    check(
      'orders_total_ck',
      sql`${table.totalMinor} = ${table.subtotalMinor} + ${table.shippingMinor}`,
    ),
  ],
);

export const orderItems = sqliteTable(
  'order_items',
  {
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id),
    variantId: text('variant_id')
      .notNull()
      .references(() => variants.id),
    sku: text('sku').notNull(),
    titleSnapshot: text('title_snapshot').notNull(),
    labelSnapshot: text('label_snapshot').notNull(),
    unitPriceMinor: integer('unit_price_minor').notNull(),
    qty: integer('qty').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orderId, table.variantId] }),
    check('order_items_qty_ck', sql`${table.qty} >= 1`),
    check('order_items_price_ck', sql`${table.unitPriceMinor} > 0`),
  ],
);

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref').notNull().unique(),
    status: text('status').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull().default('PLN'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('payments_order_idx').on(table.orderId),
    check('payments_amount_ck', sql`${table.amountMinor} > 0`),
  ],
);

export const paymentEvents = sqliteTable(
  'payment_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    receivedAt: integer('received_at').notNull(),
    processedAt: integer('processed_at'),
    outcome: text('outcome'),
  },
  (table) => [primaryKey({ columns: [table.provider, table.eventId] })],
);

export const waitlistSubscribers = sqliteTable(
  'waitlist_subscribers',
  {
    id: text('id').primaryKey(),
    emailNormalized: text('email_normalized').notNull().unique(),
    status: text('status').notNull(),
    confirmTokenHash: text('confirm_token_hash'),
    confirmTokenExpiresAt: integer('confirm_token_expires_at'),
    unsubscribeTokenHash: text('unsubscribe_token_hash'),
    createdAt: integer('created_at').notNull(),
    confirmedAt: integer('confirmed_at'),
    unsubscribedAt: integer('unsubscribed_at'),
    consentVersion: text('consent_version'),
    source: text('source'),
  },
  (table) => [
    index('waitlist_confirm_token_idx').on(table.confirmTokenHash),
    index('waitlist_unsubscribe_token_idx').on(table.unsubscribeTokenHash),
    check('waitlist_status_ck', sql`${table.status} IN ('pending', 'confirmed', 'unsubscribed')`),
  ],
);

export const emailOutbox = sqliteTable(
  'email_outbox',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    toEmail: text('to_email').notNull(),
    payload: text('payload').notNull(),
    status: text('status').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: integer('next_attempt_at').notNull(),
    dedupeKey: text('dedupe_key').notNull().unique(),
    createdAt: integer('created_at').notNull(),
    sentAt: integer('sent_at'),
    error: text('error'),
  },
  (table) => [
    index('email_outbox_due_idx').on(table.status, table.nextAttemptAt),
    check(
      'email_outbox_status_ck',
      sql`${table.status} IN ('pending', 'sending', 'sent', 'dead_letter')`,
    ),
    check('email_outbox_attempts_ck', sql`${table.attempts} >= 0`),
  ],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: integer('at').notNull(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    before: text('before'),
    after: text('after'),
  },
  (table) => [
    index('audit_log_entity_idx').on(table.entityType, table.entityId, table.at),
    index('audit_log_at_idx').on(table.at),
  ],
);

export const counters = sqliteTable('counters', {
  name: text('name').primaryKey(),
  value: integer('value').notNull().default(0),
});
