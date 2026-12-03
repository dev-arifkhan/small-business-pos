CREATE TABLE IF NOT EXISTS email_otps (
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  PRIMARY KEY (email, purpose)
);
CREATE INDEX IF NOT EXISTS idx_email_otps_expiry ON email_otps(expires_at);
