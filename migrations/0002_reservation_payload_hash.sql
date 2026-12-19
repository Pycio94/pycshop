-- M7 additive migration: store canonical cart payload hash for strict idempotency checks
ALTER TABLE reservations ADD COLUMN payload_hash TEXT;
