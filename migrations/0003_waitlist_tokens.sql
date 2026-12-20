-- M9: Waitlist confirm token expiry & unsubscribe token hash indexes
ALTER TABLE waitlist_subscribers ADD COLUMN confirm_token_expires_at INTEGER;
ALTER TABLE waitlist_subscribers ADD COLUMN unsubscribe_token_hash TEXT;

CREATE INDEX IF NOT EXISTS waitlist_confirm_token_idx
  ON waitlist_subscribers (confirm_token_hash);

CREATE INDEX IF NOT EXISTS waitlist_unsubscribe_token_idx
  ON waitlist_subscribers (unsubscribe_token_hash);
