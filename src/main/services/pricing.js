'use strict';
// Authoritative price calculation. The renderer only sends product ids, quantities and the
// discounts the cashier typed; every amount is recomputed here from the database.
const db = require('./db');
const V = require('./validate');
const Money = require('../../shared/money');
const Settings = require('./settings');
const Offers = require('./offers');
const { AppError } = require('./errors');

const pct = (amount, bp) => Math.round(amount * bp / 10000);

function parseDiscount(x, name) {
  if (!x || x.value === '' || x.value == null) return null;
  const type = V.oneOf(x.type, `${name} type`, ['percent', 'fixed']);
  const value = type === 'percent' ? V.percentBp(x.value, name) : V.money(x.value, name);
  return value > 0 ? { type, value } : null;
}

function productOfferDiscount(o, p, qty, gross) {
  if (o.type === 'percent') return pct(gross, o.value);
  if (o.type === 'fixed') return Math.min(o.value, p.price) * qty;          // amount off each unit
  if (o.type === 'bogo') {
    const group = o.buy_qty + o.get_qty;
    return Math.floor(qty / group) * o.get_qty * p.price;
  }
  return 0;
}

/**
 * input: { items: [{productId, qty, discount?:{type,value}}], billDiscount?: {type,value} }
 * opts:  { role }   -> cashiers are limited by the owner's manual-discount cap
 */
function quote(input, opts = {}) {
  const d = db.get();
  const S = Settings.getAll();
  const role = opts.role || 'owner';
  const stack = S.allow_discount_stacking;
  const items = Array.isArray(input && input.items) ? input.items : [];
  if (items.length > 300) throw new AppError('Too many items in one bill.');

  const merged = new Map();
  for (const it of items) {
    const id = V.int(it.productId, 'Product', { min: 1 });
    const qty = V.int(it.qty, 'Quantity', { min: 1, max: 100000 });
    const disc = parseDiscount(it.discount, 'Item discount');
    const m = merged.get(id);
    if (m) { m.qty += qty; if (!m.discount && disc) m.discount = disc; } else merged.set(id, { id, qty, discount: disc });
  }

  const offers = S.offers_enabled ? Offers.activeNow() : [];
  const getProduct = d.prepare('SELECT * FROM products WHERE id=?');
  const lines = [];
  let blocked = null;

  for (const m of merged.values()) {
    const p = getProduct.get(m.id);
    if (!p) throw new AppError('A product in the cart no longer exists. Please remove it.');
    if (!p.active) throw new AppError(`"${p.name}" is inactive and cannot be sold.`);
    const gross = p.price * m.qty;

    let offerD = 0, offerName = null;
    for (const o of offers) {
      if (o.target !== 'product' || o.product_id !== p.id) continue;
      const dd = Math.min(gross, productOfferDiscount(o, p, m.qty, gross));
      if (dd > offerD) { offerD = dd; offerName = o.name; }
    }

    let discount = 0, label = null, manual = 0;
    if (stack) {
      discount = offerD; label = offerD ? offerName : null;
      if (m.discount) {
        const remaining = gross - offerD;
        manual = m.discount.type === 'percent' ? pct(remaining, m.discount.value) : Math.min(m.discount.value, remaining);
        if (manual > 0) { discount += manual; label = label ? `${label} + manual` : 'Manual discount'; }
      }
    } else if (m.discount) {
      manual = m.discount.type === 'percent' ? pct(gross, m.discount.value) : Math.min(m.discount.value, gross);
      discount = manual; label = manual ? 'Manual discount' : null;
    } else { discount = offerD; label = offerD ? offerName : null; }

    const insufficient = !S.allow_negative_stock && p.stock < m.qty;
    if (insufficient && !blocked) blocked = `Only ${Math.max(p.stock, 0)} of "${p.name}" in stock.`;
    lines.push({
      productId: p.id, name: p.name, code: p.code, qty: m.qty, unitPrice: p.price, cost: p.cost,
      gross, discount, discountLabel: label, net: gross - discount, manual,
      stock: p.stock, insufficient, rawDiscount: m.discount,
    });
  }

  const subtotal = lines.reduce((s, l) => s + l.gross, 0);
  let lineDisc = lines.reduce((s, l) => s + l.discount, 0);

  const bm = parseDiscount(input && input.billDiscount, 'Bill discount');
  function billDiscountOn(base) {
    if (bm) {
      const amount = bm.type === 'percent' ? pct(base, bm.value) : Math.min(bm.value, base);
      return { amount, label: 'Manual discount', manual: true };
    }
    let best = { amount: 0, label: null, manual: false };
    for (const o of offers) {
      if (o.target !== 'bill' || subtotal < o.min_bill) continue;
      const amount = o.type === 'percent' ? pct(base, o.value) : Math.min(o.value, base);
      if (amount > best.amount) best = { amount, label: o.name, manual: false };
    }
    return best;
  }

  const notes = [];
  let bill = { amount: 0, label: null, manual: false };
  if (stack) {
    bill = billDiscountOn(subtotal - lineDisc);
  } else {
    const b = billDiscountOn(subtotal);
    if (b.amount > 0 && lineDisc > 0) {
      if (b.amount > lineDisc) {
        notes.push(`Bill discount "${b.label}" is better than the item discounts, so item discounts were not applied (discounts do not stack).`);
        for (const l of lines) { l.discount = 0; l.discountLabel = null; l.net = l.gross; l.manual = 0; }
        lineDisc = 0; bill = b;
      } else {
        notes.push(`Item discounts are better than the bill discount "${b.label}", so the bill discount was not applied (discounts do not stack).`);
      }
    } else bill = b;
  }

  const manualApplied = lines.reduce((s, l) => s + l.manual, 0) + (bill.manual ? bill.amount : 0);
  if (role === 'cashier') {
    const cap = pct(subtotal, S.cashier_max_discount_pct * 100);
    if (manualApplied > cap) blocked = `Manual discounts above ${S.cashier_max_discount_pct}% of the bill need an owner.`;
  }

  const discountTotal = lineDisc + bill.amount;
  const net = subtotal - discountTotal;
  let tax = 0, total = net;
  const taxOn = S.tax_enabled && S.tax_rate_bp > 0;
  if (taxOn) {
    if (S.tax_inclusive) tax = net - Math.round(net * 10000 / (10000 + S.tax_rate_bp));
    else { tax = pct(net, S.tax_rate_bp); total = net + tax; }
  }

  return {
    lines, subtotal, lineDiscount: lineDisc, billDiscount: bill.amount, billDiscountLabel: bill.label,
    discountTotal, tax, taxName: taxOn ? S.tax_name : null, taxRateBp: taxOn ? S.tax_rate_bp : 0,
    taxInclusive: S.tax_inclusive, net, total, notes, blocked, manualApplied,
  };
}

module.exports = { quote, parseDiscount };
