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

CREATE TABLE IF NOT EXISTS otp_ip_limits (
  ip_hash TEXT PRIMARY KEY,
  day_key TEXT NOT NULL,
  send_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS otp_global_limits (
  day_key TEXT PRIMARY KEY,
  send_count INTEGER NOT NULL DEFAULT 0
);
