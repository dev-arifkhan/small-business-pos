'use strict';
const db = require('./db');
const V = require('./validate');
const Products = require('./products');
const Audit = require('./audit');
const { AppError } = require('./errors');

function adjust(data, user) {
  const d = db.get();
  const id = V.int(data.productId, 'Product', { min: 1 });
  const mode = V.oneOf(data.mode, 'Adjustment type', ['add', 'remove', 'set']);
  const qty = V.int(data.qty, 'Quantity', { min: mode === 'set' ? -1000000 : 1, max: 10000000 });
  const reason = V.str(data.reason, 'Reason', { required: true, min: 3, max: 200 });
  return d.transaction(() => {
    const p = d.prepare('SELECT id,name,stock FROM products WHERE id=?').get(id);
    if (!p) throw new AppError('Product not found.');
    const target = mode === 'add' ? p.stock + qty : mode === 'remove' ? p.stock - qty : qty;
    d.prepare('UPDATE products SET stock=?, updated_at=? WHERE id=?').run(target, new Date().toISOString(), id);
    Products.addMovement(id, target - p.stock, target, reason, null, user);
    Audit.log(user, 'stock.adjust', `${p.name}: ${p.stock} -> ${target} (${reason})`);
    return { id, stock: target };
  })();
}

function history({ productId, limit = 200, offset = 0 } = {}) {
  const d = db.get();
  const args = []; let w = '';
  if (productId) { w = 'WHERE m.product_id = ?'; args.push(V.int(productId, 'Product', { min: 1 })); }
  return d.prepare(`SELECT m.*, p.name AS product_name, p.code AS product_code FROM stock_movements m
    JOIN products p ON p.id = m.product_id ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?`)
    .all(...args, V.int(limit, 'Limit', { min: 1, max: 1000 }), V.int(offset, 'Offset', { min: 0 }));
}

module.exports = { adjust, history };
