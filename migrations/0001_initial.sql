-- M5 initial D1 schema (matches src/db/schema.ts and SPEC.md §3.2)

CREATE TABLE IF NOT EXISTS drops (
  id                  TEXT PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  title               TEXT NOT NULL,
  opens_at            INTEGER NOT NULL,
  closes_at           INTEGER,
  announce_at         INTEGER,
  max_items_per_order INTEGER NOT NULL DEFAULT 3 CHECK (max_items_per_order >= 1),
  hold_minutes        INTEGER NOT NULL DEFAULT 10 CHECK (hold_minutes >= 1 AND hold_minutes <= 60),
  catalog_version     INTEGER NOT NULL DEFAULT 1,
  synced_at           INTEGER NOT NULL,
  sales_enabled       INTEGER NOT NULL DEFAULT 1 CHECK (sales_enabled IN (0, 1)),
  closed_early_at     INTEGER,
  announced_at        INTEGER,
  CHECK (closes_at IS NULL OR closes_at > opens_at)
);

CREATE TABLE IF NOT EXISTS products (
  id       TEXT PRIMARY KEY,
  drop_id  TEXT NOT NULL REFERENCES drops(id),
  slug     TEXT NOT NULL UNIQUE,
  title    TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS products_drop_idx ON products (drop_id, position);

CREATE TABLE IF NOT EXISTS variants (
  id               TEXT PRIMARY KEY,
  sku              TEXT NOT NULL UNIQUE,
  product_id       TEXT NOT NULL REFERENCES products(id),
  label            TEXT NOT NULL,
  price_minor      INTEGER NOT NULL CHECK (price_minor > 0),
  edition_size     INTEGER NOT NULL CHECK (edition_size >= 0),
  stock_adjustment INTEGER NOT NULL DEFAULT 0,
  sold             INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
  reserved         INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  max_per_order    INTEGER NOT NULL DEFAULT 1 CHECK (max_per_order >= 1),
  parcel_size      TEXT NOT NULL DEFAULT 'A' CHECK (parcel_size IN ('A', 'B', 'C')),
  weight_g         INTEGER CHECK (weight_g IS NULL OR weight_g > 0),
  is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  CHECK (edition_size + stock_adjustment >= 0),
  CHECK (sold + reserved <= edition_size + stock_adjustment)
);
CREATE INDEX IF NOT EXISTS variants_product_idx ON variants (product_id);

CREATE TABLE IF NOT EXISTS reservations (
  id              TEXT PRIMARY KEY,
  session_hash    TEXT NOT NULL,
  ip_hash         TEXT,
  idempotency_key TEXT,
  status          TEXT NOT NULL CHECK (status IN ('active', 'converted', 'released', 'expired')),
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  extended_at     INTEGER,
  UNIQUE (session_hash, idempotency_key)
);
CREATE INDEX IF NOT EXISTS reservations_due ON reservations (status, expires_at);
CREATE INDEX IF NOT EXISTS reservations_session ON reservations (session_hash, status);
CREATE INDEX IF NOT EXISTS reservations_ip ON reservations (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS reservation_items (
  reservation_id   TEXT NOT NULL REFERENCES reservations(id),
  variant_id       TEXT NOT NULL REFERENCES variants(id),
  qty              INTEGER NOT NULL CHECK (qty >= 1),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor > 0),
  PRIMARY KEY (reservation_id, variant_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  public_number     TEXT NOT NULL UNIQUE,
  status            TEXT NOT NULL CHECK (
    status IN (
      'pending_payment',
      'paid',
      'packed',
      'shipped',
      'delivered',
      'cancelled',
      'expired',
      'refund_required',
      'refunded'
    )
  ),
  reservation_id    TEXT NOT NULL UNIQUE REFERENCES reservations(id),
  email             TEXT NOT NULL,
  full_name         TEXT NOT NULL,
  phone             TEXT NOT NULL,
  shipping_method   TEXT NOT NULL,
  shipping_data     TEXT NOT NULL,
  billing_data      TEXT,
  subtotal_minor    INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  shipping_minor    INTEGER NOT NULL CHECK (shipping_minor >= 0),
  total_minor       INTEGER NOT NULL CHECK (total_minor = subtotal_minor + shipping_minor),
  currency          TEXT NOT NULL DEFAULT 'PLN',
  access_token_hash TEXT NOT NULL,
  tracking_number   TEXT,
  created_at        INTEGER NOT NULL,
  paid_at           INTEGER,
  shipped_at        INTEGER,
  cancelled_at      INTEGER,
  notes             TEXT
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status, created_at);

CREATE TABLE IF NOT EXISTS order_items (
  order_id         TEXT NOT NULL REFERENCES orders(id),
  variant_id       TEXT NOT NULL REFERENCES variants(id),
  sku              TEXT NOT NULL,
  title_snapshot   TEXT NOT NULL,
  label_snapshot   TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor > 0),
  qty              INTEGER NOT NULL CHECK (qty >= 1),
  PRIMARY KEY (order_id, variant_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id           TEXT PRIMARY KEY,
  order_id     TEXT NOT NULL REFERENCES orders(id),
  provider     TEXT NOT NULL,
  provider_ref TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency     TEXT NOT NULL DEFAULT 'PLN',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);

CREATE TABLE IF NOT EXISTS payment_events (
  provider     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  type         TEXT NOT NULL,
  received_at  INTEGER NOT NULL,
  processed_at INTEGER,
  outcome      TEXT,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE IF NOT EXISTS waitlist_subscribers (
  id                 TEXT PRIMARY KEY,
  email_normalized   TEXT NOT NULL UNIQUE,
  status             TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
  confirm_token_hash TEXT,
  created_at         INTEGER NOT NULL,
  confirmed_at       INTEGER,
  unsubscribed_at    INTEGER,
  consent_version    TEXT,
  source             TEXT
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  to_email        TEXT NOT NULL,
  payload         TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'dead_letter')),
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL,
  dedupe_key      TEXT NOT NULL UNIQUE,
  created_at      INTEGER NOT NULL,
  sent_at         INTEGER,
  error           TEXT
);
CREATE INDEX IF NOT EXISTS email_outbox_due_idx ON email_outbox (status, next_attempt_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id          TEXT PRIMARY KEY,
  at          INTEGER NOT NULL,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  before      TEXT,
  after       TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON audit_log (entity_type, entity_id, at);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at);

CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO counters (name, value) VALUES ('order_number', 0);
