'use strict';
const db = require('./db');
const V = require('./validate');
const Audit = require('./audit');
const { AppError } = require('./errors');

function now() { return new Date().toISOString(); }

function parseProduct(data) {
  const name = V.str(data.name, 'Product name', { required: true, max: 120 });
  let code = V.str(data.code, 'Product code / barcode', { max: 64 });
  if (/\s/.test(code)) throw new AppError('Product code cannot contain spaces.');
  return {
    name,
    code: code || null,
    category: V.str(data.category, 'Category', { max: 60 }),
    price: V.money(data.price, 'Selling price'),
    cost: V.money(data.buying_price == null || data.buying_price === '' ? data.cost : data.buying_price, 'Buying price', { required: false }),
    stock: V.int(data.stock == null || data.stock === '' ? 0 : data.stock, 'Stock quantity', { min: -1000000, max: 10000000 }),
    low_stock: V.int(data.low_stock == null || data.low_stock === '' ? 5 : data.low_stock, 'Low-stock threshold', { min: 0, max: 1000000 }),
    active: V.bool(data.active) ? 1 : 0,
  };
}

function mapUnique(e) {
  if (e && String(e.code).startsWith('SQLITE_CONSTRAINT_UNIQUE')) return new AppError('Another product already uses that code / barcode.');
  return e;
}

function addMovement(productId, change, balance, reason, ref, user) {
  db.get().prepare('INSERT INTO stock_movements(product_id,change,balance,reason,ref,user_name,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(productId, change, balance, reason, ref || null, user ? user.username : null, now());
}

function create(data, user) {
  const p = parseProduct(data);
  const d = db.get();
  try {
    return d.transaction(() => {
      const info = d.prepare(`INSERT INTO products(name,code,category,price,cost,buying_price,stock,low_stock,active,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(p.name, p.code, p.category, p.price, p.cost, p.cost, p.stock, p.low_stock, p.active, now(), now());
      const id = Number(info.lastInsertRowid);
      if (p.stock !== 0) addMovement(id, p.stock, p.stock, 'Opening stock', null, user);
      Audit.log(user, 'product.create', `${p.name} (#${id})`);
      return id;
    })();
  } catch (e) { throw mapUnique(e); }
}

function update(id, data, user, reason = 'Edited in product form') {
  id = V.int(id, 'Product', { min: 1 });
  const p = parseProduct(data);
  const d = db.get();
  try {
    d.transaction(() => {
      const old = d.prepare('SELECT * FROM products WHERE id=?').get(id);
      if (!old) throw new AppError('Product not found.');
      d.prepare(`UPDATE products SET name=?,code=?,category=?,price=?,cost=?,buying_price=?,stock=?,low_stock=?,active=?,updated_at=? WHERE id=?`)
        .run(p.name, p.code, p.category, p.price, p.cost, p.cost, p.stock, p.low_stock, p.active, now(), id);
      if (p.stock !== old.stock) addMovement(id, p.stock - old.stock, p.stock, reason, null, user);
      Audit.log(user, 'product.update', `${p.name} (#${id})`);
    })();
  } catch (e) { throw mapUnique(e); }
  return id;
}

function remove(id, user) {
  id = V.int(id, 'Product', { min: 1 });
  const d = db.get();
  const old = d.prepare('SELECT name FROM products WHERE id=?').get(id);
  if (!old) throw new AppError('Product not found.');
  d.prepare('DELETE FROM products WHERE id=?').run(id);
  Audit.log(user, 'product.delete', `${old.name} (#${id})`);
}

function get(id) {
  const p = db.get().prepare('SELECT * FROM products WHERE id=?').get(V.int(id, 'Product', { min: 1 }));
  if (!p) throw new AppError('Product not found.');
  return p;
}

// Management list (owner): filters + paging.
function list({ q = '', category = '', status = 'all', lowOnly = false, limit = 100, offset = 0 } = {}) {
  const where = []; const args = [];
  q = V.str(String(q || ''), 'Search', { max: 100 });
  if (q) { where.push("(name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')"); const l = `%${V.likeEscape(q)}%`; args.push(l, l); }
  if (category) { where.push('category = ?'); args.push(String(category)); }
  if (status === 'active') where.push('active=1'); else if (status === 'inactive') where.push('active=0');
  if (lowOnly) where.push('stock <= low_stock AND active=1');
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const d = db.get();
  const total = d.prepare(`SELECT COUNT(*) c FROM products ${w}`).get(...args).c;
  const rows = d.prepare(`SELECT * FROM products ${w} ORDER BY name COLLATE NOCASE LIMIT ? OFFSET ?`)
    .all(...args, V.int(limit, 'Limit', { min: 1, max: 500 }), V.int(offset, 'Offset', { min: 0 }));
  return { rows, total };
}

// Billing search (active products only): exact code match first, then name/code contains.
function search(q) {
  q = V.str(String(q || ''), 'Search', { max: 100 });
  const d = db.get();
  if (!q) return d.prepare('SELECT id,name,code,category,price,stock,low_stock FROM products WHERE active=1 ORDER BY name COLLATE NOCASE LIMIT 40').all();
  const l = `%${V.likeEscape(q)}%`;
  return d.prepare(`SELECT id,name,code,category,price,stock,low_stock FROM products
    WHERE active=1 AND (name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')
    ORDER BY (code = ? COLLATE NOCASE) DESC, (name LIKE ? ESCAPE '\\') DESC, name COLLATE NOCASE LIMIT 40`)
    .all(l, l, q, `${V.likeEscape(q)}%`);
}

function categories() {
  return db.get().prepare("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category COLLATE NOCASE").all().map((r) => r.category);
}

module.exports = { create, update, remove, get, list, search, categories, addMovement };
