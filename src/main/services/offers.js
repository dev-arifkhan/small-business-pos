'use strict';
const db = require('./db');
const V = require('./validate');
const Audit = require('./audit');
const Money = require('../../shared/money');
const { AppError } = require('./errors');

function describe(o, cur = { code: 'INR', symbol: '₹' }) {
  const where = o.target === 'bill' ? 'on the whole bill' : `on ${o.product_name || 'a product'}`;
  const min = o.target === 'bill' && o.min_bill > 0 ? ` (min bill ${Money.fmt(o.min_bill, cur)})` : '';
  if (o.type === 'percent') return `${Money.bpToStr(o.value)}% off ${where}${min}`;
  if (o.type === 'fixed') return `${Money.fmt(o.value, cur)} off ${o.target === 'bill' ? 'the bill' : 'each unit of ' + (o.product_name || 'a product')}${min}`;
  return `Buy ${o.buy_qty} get ${o.get_qty} free on ${o.product_name || 'a product'}`;
}

function statusOf(o, today = V.localDate()) {
  if (!o.active) return 'disabled';
  if (o.start_date && today < o.start_date) return 'scheduled';
  if (o.end_date && today > o.end_date) return 'expired';
  return 'live';
}

function list() {
  const rows = db.get().prepare(`SELECT o.*, p.name AS product_name FROM offers o LEFT JOIN products p ON p.id=o.product_id
    ORDER BY o.active DESC, o.id DESC`).all();
  return rows.map((o) => ({ ...o, status: statusOf(o), summary: describe(o) }));
}

// Offers that apply right now (enabled and inside their date window).
function activeNow() {
  const today = V.localDate();
  return db.get().prepare(`SELECT o.*, p.name AS product_name FROM offers o LEFT JOIN products p ON p.id=o.product_id
    WHERE o.active=1 AND (o.start_date IS NULL OR o.start_date <= ?) AND (o.end_date IS NULL OR o.end_date >= ?)
    ORDER BY o.id`).all(today, today);
}

function parse(data) {
  const name = V.str(data.name, 'Offer name', { required: true, max: 80 });
  const type = V.oneOf(data.type, 'Offer type', ['percent', 'fixed', 'bogo']);
  const target = type === 'bogo' ? 'product' : V.oneOf(data.target, 'Applies to', ['bill', 'product']);
  let product_id = null;
  if (target === 'product') {
    product_id = V.int(data.product_id, 'Product', { min: 1 });
    if (!db.get().prepare('SELECT 1 FROM products WHERE id=?').get(product_id)) throw new AppError('Choose a valid product for this offer.');
  }
  let value = 0, buy_qty = 0, get_qty = 0;
  if (type === 'percent') {
    value = V.percentBp(data.value, 'Discount percentage');
    if (value <= 0) throw new AppError('Discount percentage must be greater than 0.');
  } else if (type === 'fixed') {
    value = V.money(data.value, 'Discount amount');
    if (value <= 0) throw new AppError('Discount amount must be greater than 0.');
  } else {
    buy_qty = V.int(data.buy_qty, 'Buy quantity', { min: 1, max: 1000 });
    get_qty = V.int(data.get_qty, 'Free quantity', { min: 1, max: 1000 });
  }
  const min_bill = target === 'bill' ? (V.money(data.min_bill, 'Minimum bill', { required: false }) || 0) : 0;
  const start_date = V.dateStr(data.start_date, 'Start date');
  const end_date = V.dateStr(data.end_date, 'End date');
  if (start_date && end_date && end_date < start_date) throw new AppError('End date must not be before the start date.');
  return { name, type, target, product_id, value, buy_qty, get_qty, min_bill, start_date, end_date, active: V.bool(data.active) ? 1 : 0 };
}

function save(data, user) {
  const o = parse(data);
  const d = db.get();
  if (data.id) {
    const id = V.int(data.id, 'Offer', { min: 1 });
    const info = d.prepare(`UPDATE offers SET name=?,type=?,target=?,product_id=?,value=?,buy_qty=?,get_qty=?,min_bill=?,start_date=?,end_date=?,active=? WHERE id=?`)
      .run(o.name, o.type, o.target, o.product_id, o.value, o.buy_qty, o.get_qty, o.min_bill, o.start_date, o.end_date, o.active, id);
    if (!info.changes) throw new AppError('Offer not found.');
    Audit.log(user, 'offer.update', `${o.name} (#${id})`);
    return id;
  }
  const info = d.prepare(`INSERT INTO offers(name,type,target,product_id,value,buy_qty,get_qty,min_bill,start_date,end_date,active,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(o.name, o.type, o.target, o.product_id, o.value, o.buy_qty, o.get_qty, o.min_bill, o.start_date, o.end_date, o.active, new Date().toISOString());
  Audit.log(user, 'offer.create', o.name);
  return Number(info.lastInsertRowid);
}

function toggle(id, active, user) {
  id = V.int(id, 'Offer', { min: 1 });
  const info = db.get().prepare('UPDATE offers SET active=? WHERE id=?').run(V.bool(active) ? 1 : 0, id);
  if (!info.changes) throw new AppError('Offer not found.');
  Audit.log(user, 'offer.toggle', `#${id} -> ${V.bool(active)}`);
}

function remove(id, user) {
  id = V.int(id, 'Offer', { min: 1 });
  db.get().prepare('DELETE FROM offers WHERE id=?').run(id);
  Audit.log(user, 'offer.delete', `#${id}`);
}

module.exports = { list, activeNow, save, toggle, remove, describe, statusOf };
