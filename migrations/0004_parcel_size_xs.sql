-- M13: Widen variants.parcel_size CHECK constraint to include 'XS' (InPost Mini Paczka)
-- Stages and restores FK child rows so DROP TABLE variants never trips SQLite/D1 deferred FK errors.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE _tmp_reservation_items AS SELECT * FROM reservation_items;
CREATE TABLE _tmp_order_items AS SELECT * FROM order_items;
DELETE FROM reservation_items;
DELETE FROM order_items;

CREATE TABLE variants_new (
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
  parcel_size      TEXT NOT NULL DEFAULT 'A' CHECK (parcel_size IN ('XS', 'A', 'B', 'C')),
  weight_g         INTEGER CHECK (weight_g IS NULL OR weight_g > 0),
  is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  CHECK (edition_size + stock_adjustment >= 0),
  CHECK (sold + reserved <= edition_size + stock_adjustment)
);

INSERT INTO variants_new (
  id, sku, product_id, label, price_minor, edition_size, stock_adjustment,
  sold, reserved, max_per_order, parcel_size, weight_g, is_active
)
SELECT
  id, sku, product_id, label, price_minor, edition_size, stock_adjustment,
  sold, reserved, max_per_order, parcel_size, weight_g, is_active
FROM variants;

DROP TABLE variants;
ALTER TABLE variants_new RENAME TO variants;
CREATE INDEX IF NOT EXISTS variants_product_idx ON variants (product_id);

INSERT INTO reservation_items SELECT * FROM _tmp_reservation_items;
INSERT INTO order_items SELECT * FROM _tmp_order_items;
DROP TABLE _tmp_reservation_items;
DROP TABLE _tmp_order_items;
