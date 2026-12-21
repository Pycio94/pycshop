-- M14 (Gate G3): Record the accepted legal terms/privacy version on every order.
ALTER TABLE orders ADD COLUMN consent_version TEXT;
