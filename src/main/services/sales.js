'use strict';
const db = require('./db');
const V = require('./validate');
const Money = require('../../shared/money');
const Settings = require('./settings');
const Pricing = require('./pricing');
const Products = require('./products');
const Audit = require('./audit');
const { AppError } = require('./errors');

const METHODS = ['Cash', 'UPI', 'Card', 'Other'];

function formatInvoice(prefix, n) {
  return `${prefix ? prefix + '-' : ''}${String(n).padStart(6, '0')}`;
}

function redactSale(sale, user) {
  if (!sale || user.role === 'owner') return sale;
  return { ...sale, items: sale.items.map(({ cost, ...item }) => item) };
}

function getSale(id) {
  const d = db.get();
  const sale = d.prepare('SELECT * FROM sales WHERE id=?').get(V.int(id, 'Sale', { min: 1 }));
  if (!sale) throw new AppError('Sale not found.');
  sale.items = d.prepare('SELECT * FROM sale_items WHERE sale_id=? ORDER BY id').all(sale.id);
  return sale;
}

function quote(input, user) {
  const q = Pricing.quote(input, { role: user.role });
  const { lines, ...rest } = q;
  return { ...rest, lines: lines.map(({ cost, rawDiscount, ...l }) => l) };
}

/**
 * Finalises a sale inside a single IMMEDIATE transaction. The client-generated token makes the call
 * idempotent: a repeated click / retry returns the already-saved sale instead of creating a second one.
 */
function checkout(input, user) {
  const d = db.get();
  const token = V.str(input && input.clientToken, 'Sale token', { required: true, min: 8, max: 80 });
  const existing = d.prepare('SELECT id FROM sales WHERE client_token=?').get(token);
  if (existing) return { sale: redactSale(getSale(existing.id), user), duplicate: true };

  const pay = (input && input.payment) || {};
  const method = V.oneOf(pay.method, 'Payment method', METHODS);

  const run = d.transaction(() => {
    const q = Pricing.quote(input, { role: user.role });
    if (!q.lines.length) throw new AppError('The cart is empty.');
    if (q.blocked) throw new AppError(q.blocked);

    let received = q.total, change = 0;
    if (method === 'Cash') {
      if (pay.received !== '' && pay.received != null) {
        received = V.money(pay.received, 'Amount received');
        if (received < q.total) throw new AppError('Amount received is less than the total.');
        change = received - q.total;
      }
    }

    const S = Settings.getAll();
    const n = parseInt(Settings.getInternal('invoice_next'), 10) || 1;
    const invoice = formatInvoice(S.invoice_prefix, n);
    Settings.setInternal('invoice_next', n + 1);

    const createdAt = new Date().toISOString();
    const info = d.prepare(`INSERT INTO sales(invoice_no,client_token,created_at,user_id,cashier_name,subtotal,line_discount,bill_discount,
        bill_discount_label,discount_total,tax_total,tax_name,tax_rate_bp,tax_inclusive,total,payment_method,amount_received,change_due)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(invoice, token, createdAt, user.id, user.display_name, q.subtotal, q.lineDiscount, q.billDiscount, q.billDiscountLabel,
        q.discountTotal, q.tax, q.taxName, q.taxRateBp, q.taxInclusive ? 1 : 0, q.total, method, received, change);
    const saleId = Number(info.lastInsertRowid);

    const insItem = d.prepare(`INSERT INTO sale_items(sale_id,product_id,name,code,qty,unit_price,gross,discount,discount_label,net,cost)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    const upStock = d.prepare('UPDATE products SET stock = stock - ?, updated_at=? WHERE id=?');
    const readStock = d.prepare('SELECT stock FROM products WHERE id=?');
    for (const l of q.lines) {
      insItem.run(saleId, l.productId, l.name, l.code, l.qty, l.unitPrice, l.gross, l.discount, l.discountLabel, l.net, l.cost);
      upStock.run(l.qty, createdAt, l.productId);
      const bal = readStock.get(l.productId).stock;
      Products.addMovement(l.productId, -l.qty, bal, 'Sale', invoice, user);
    }
    Audit.log(user, 'sale.create', `${invoice} total=${q.total} via ${method}`);
    return saleId;
  });

  try {
    return { sale: redactSale(getSale(run.immediate()), user), duplicate: false };
  } catch (e) {
    // Two identical submissions racing: the unique token index rejects the second; return the first.
    if (e && String(e.code).startsWith('SQLITE_CONSTRAINT') && /client_token/.test(e.message)) {
      const again = d.prepare('SELECT id FROM sales WHERE client_token=?').get(token);
      if (again) return { sale: redactSale(getSale(again.id), user), duplicate: true };
    }
    throw e;
  }
}

function voidSale(id, reason, user) {
  const d = db.get();
  reason = V.str(reason, 'Reason', { required: true, min: 3, max: 200 });
  d.transaction(() => {
    const sale = getSale(id);
    if (sale.status === 'voided') throw new AppError('This sale is already voided.');
    const now = new Date().toISOString();
    for (const it of sale.items) {
      if (!it.product_id) continue;
      d.prepare('UPDATE products SET stock = stock + ?, updated_at=? WHERE id=?').run(it.qty, now, it.product_id);
      const bal = d.prepare('SELECT stock FROM products WHERE id=?').get(it.product_id);
      if (bal) Products.addMovement(it.product_id, it.qty, bal.stock, 'Sale voided', sale.invoice_no, user);
    }
    d.prepare("UPDATE sales SET status='voided', void_reason=?, voided_by=?, voided_at=? WHERE id=?")
      .run(reason, user.username, now, sale.id);
    Audit.log(user, 'sale.void', `${sale.invoice_no}: ${reason}`);
  }).immediate();
  return getSale(id);
}

function buildWhere(f, user) {
  const where = []; const args = [];
  if (user.role !== 'owner') {            // cashiers: only their own sales from today
    where.push('user_id = ?'); args.push(user.id);
    where.push('created_at >= ? AND created_at < ?');
    const today = V.localDate();
    args.push(V.dayStartISO(today), V.dayEndISO(today));
  } else {
    const from = V.dateStr(f.dateFrom, 'From date'); const to = V.dateStr(f.dateTo, 'To date');
    if (from) { where.push('created_at >= ?'); args.push(V.dayStartISO(from)); }
    if (to) { where.push('created_at < ?'); args.push(V.dayEndISO(to)); }
  }
  const inv = V.str(f.invoice || '', 'Invoice', { max: 40 });
  if (inv) { where.push("invoice_no LIKE ? ESCAPE '\\'"); args.push(`%${V.likeEscape(inv)}%`); }
  if (f.method) { where.push('payment_method = ?'); args.push(V.oneOf(f.method, 'Payment method', METHODS)); }
  if (f.status) { where.push('status = ?'); args.push(V.oneOf(f.status, 'Status', ['completed', 'voided'])); }
  return { w: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
}

function list(f = {}, user) {
  const d = db.get();
  const { w, args } = buildWhere(f, user);
  const limit = V.int(f.limit == null ? 50 : f.limit, 'Limit', { min: 1, max: 1000 });
  const offset = V.int(f.offset == null ? 0 : f.offset, 'Offset', { min: 0 });
  const rows = d.prepare(`SELECT s.*, (SELECT COALESCE(SUM(qty),0) FROM sale_items WHERE sale_id=s.id) AS item_count
    FROM sales s ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const t = d.prepare(`SELECT COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN status='completed' THEN total END),0) AS total,
      COALESCE(SUM(CASE WHEN status='completed' THEN discount_total END),0) AS discounts,
      COALESCE(SUM(CASE WHEN status='completed' THEN tax_total END),0) AS tax,
      SUM(status='voided') AS voided
    FROM sales ${w}`).get(...args);
  const byMethod = d.prepare(`SELECT payment_method AS method, COUNT(*) AS count, SUM(total) AS total FROM sales
    ${w ? w + " AND status='completed'" : "WHERE status='completed'"} GROUP BY payment_method`).all(...args);
  return { rows, totals: { ...t, voided: t.voided || 0 }, byMethod };
}

// A cashier may only open their own sales from today.
function getForUser(id, user) {
  const sale = getSale(id);
  if (user.role !== 'owner') {
    const today = V.localDate();
    if (sale.user_id !== user.id || V.localDate(new Date(sale.created_at)) !== today) {
      throw new AppError('You do not have access to this sale.', 'FORBIDDEN');
    }
  }
  return redactSale(sale, user);
}

function allForExport(f, user) {
  const { w, args } = buildWhere(f || {}, user);
  return db.get().prepare(`SELECT s.*, (SELECT COALESCE(SUM(qty),0) FROM sale_items WHERE sale_id=s.id) AS item_count
    FROM sales s ${w} ORDER BY id DESC LIMIT 100000`).all(...args);
}

module.exports = { quote, checkout, voidSale, getSale, getForUser, list, allForExport, formatInvoice, METHODS };
