'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA_VERSION = 4;
let db = null;
let dbFile = null;

const MIGRATIONS = {
  1: `
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name    TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('owner','cashier')),
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);

CREATE TABLE products (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  code       TEXT UNIQUE COLLATE NOCASE,
  category   TEXT NOT NULL DEFAULT '',
  price      INTEGER NOT NULL CHECK (price >= 0),
  cost       INTEGER CHECK (cost IS NULL OR cost >= 0),
  stock      INTEGER NOT NULL DEFAULT 0,
  low_stock  INTEGER NOT NULL DEFAULT 5 CHECK (low_stock >= 0),
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_products_name ON products(name COLLATE NOCASE);
CREATE INDEX idx_products_category ON products(category);

CREATE TABLE stock_movements (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  change     INTEGER NOT NULL,
  balance    INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  ref        TEXT,
  user_name  TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_movements_product ON stock_movements(product_id, id DESC);

CREATE TABLE offers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('percent','fixed','bogo')),
  target     TEXT NOT NULL CHECK (target IN ('bill','product')),
  product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
  value      INTEGER NOT NULL DEFAULT 0,   -- percent: basis points; fixed: minor units
  buy_qty    INTEGER NOT NULL DEFAULT 0,
  get_qty    INTEGER NOT NULL DEFAULT 0,
  min_bill   INTEGER NOT NULL DEFAULT 0,
  start_date TEXT,
  end_date   TEXT,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL
);

CREATE TABLE sales (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no          TEXT NOT NULL UNIQUE,
  client_token        TEXT NOT NULL UNIQUE,
  created_at          TEXT NOT NULL,
  user_id             INTEGER REFERENCES users(id),
  cashier_name        TEXT NOT NULL,
  subtotal            INTEGER NOT NULL,
  line_discount       INTEGER NOT NULL,
  bill_discount       INTEGER NOT NULL,
  bill_discount_label TEXT,
  discount_total      INTEGER NOT NULL,
  tax_total           INTEGER NOT NULL,
  tax_name            TEXT,
  tax_rate_bp         INTEGER NOT NULL DEFAULT 0,
  tax_inclusive       INTEGER NOT NULL DEFAULT 1,
  total               INTEGER NOT NULL,
  payment_method      TEXT NOT NULL CHECK (payment_method IN ('Cash','UPI','Card','Other')),
  amount_received     INTEGER NOT NULL,
  change_due          INTEGER NOT NULL,
  status              TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','voided')),
  void_reason         TEXT,
  voided_by           TEXT,
  voided_at           TEXT
);
CREATE INDEX idx_sales_created ON sales(created_at);
CREATE INDEX idx_sales_user ON sales(user_id, created_at);

CREATE TABLE sale_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id        INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id     INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name           TEXT NOT NULL,
  code           TEXT,
  qty            INTEGER NOT NULL,
  unit_price     INTEGER NOT NULL,
  gross          INTEGER NOT NULL,
  discount       INTEGER NOT NULL,
  discount_label TEXT,
  net            INTEGER NOT NULL,
  cost           INTEGER
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE audit_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL,
  user_name TEXT,
  action    TEXT NOT NULL,
  detail    TEXT
);

-- Completed sales are an accounting record: they can only be voided (by an owner), never edited or deleted.
CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales
BEGIN SELECT RAISE(ABORT, 'Sales cannot be deleted'); END;

CREATE TRIGGER sales_immutable BEFORE UPDATE OF
  invoice_no, client_token, created_at, user_id, cashier_name, subtotal, line_discount, bill_discount,
  discount_total, tax_total, total, payment_method, amount_received, change_due ON sales
BEGIN SELECT RAISE(ABORT, 'Completed sales cannot be edited'); END;

CREATE TRIGGER sale_items_immutable BEFORE UPDATE OF
  sale_id, name, code, qty, unit_price, gross, discount, net ON sale_items
BEGIN SELECT RAISE(ABORT, 'Completed sales cannot be edited'); END;
`,
  2: `
CREATE TABLE recovery_credentials (
  user_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash       TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
`,
  3: `
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN mobile TEXT;
CREATE UNIQUE INDEX idx_users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL AND email <> '';
`,
  4: `
ALTER TABLE products ADD COLUMN buying_price INTEGER CHECK (buying_price IS NULL OR buying_price >= 0);
UPDATE products SET buying_price = cost WHERE buying_price IS NULL;
CREATE INDEX idx_products_buying_price ON products(buying_price);
`,
};

function configure(d) {
  d.pragma('journal_mode = WAL');
  d.pragma('synchronous = FULL');
  d.pragma('foreign_keys = ON');
  d.pragma('busy_timeout = 5000');
}

function migrate(d) {
  const current = d.pragma('user_version', { simple: true });
  if (current > SCHEMA_VERSION) {
    throw new Error('This database was created by a newer version of the application.');
  }
  for (let n = current + 1; n <= SCHEMA_VERSION; n++) {
    d.transaction(() => {
      d.exec(MIGRATIONS[n]);
      d.pragma(`user_version = ${n}`);
    })();
  }
}

function open(file) {
  if (db) close();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new Database(file);
  try { configure(d); migrate(d); } catch (e) { d.close(); throw e; }
  db = d; dbFile = file;
  return db;
}

function get() {
  if (!db) throw new Error('Database is not open.');
  return db;
}

function close() {
  if (db) { try { db.close(); } catch (_) { /* ignore */ } }
  db = null;
}

const filePath = () => dbFile;

module.exports = { open, get, close, filePath, SCHEMA_VERSION };
