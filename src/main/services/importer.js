'use strict';
// Bulk product import from CSV. Existing products are matched by code/barcode and updated; others are created.
// run(rows, user, dryRun) validates every row; with dryRun the whole import is rolled back (preview).
const db = require('./db');
const Money = require('../../shared/money');
const Products = require('./products');
const { AppError } = require('./errors');

const MAX_ROWS = 50000;
const TEMPLATE = '\uFEFFname,code,category,price,cost,stock,low_stock,active\r\n' +
  'Masala Chai,1001,Drinks,20,8,100,10,yes\r\nSamosa,1002,Snacks,15.50,9,60,10,yes\r\n"Cold Coffee, Large",1003,Drinks,80,35,40,5,yes\r\n';

const norm = (s) => String(s).toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
const ALIASES = {
  name: ['name', 'product', 'product name', 'item', 'item name'],
  code: ['code', 'barcode', 'product code', 'sku', 'item code', 'bar code'],
  category: ['category', 'group'],
  price: ['price', 'selling price', 'sale price', 'mrp', 'rate'],
  cost: ['cost', 'cost price', 'purchase price'],
  stock: ['stock', 'quantity', 'qty', 'stock quantity', 'opening stock'],
  low_stock: ['low stock', 'low stock threshold', 'reorder level', 'min stock'],
  active: ['active', 'status'],
};

function parseCsv(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const first = text.split(/\r?\n/, 1)[0];
  let delim = ',', best = -1;
  for (const d of [',', ';', '\t']) { const c = first.split(d).length; if (c > best) { best = c; delim = d; } }
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; rows.push(row); row = []; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function mapHeader(header) {
  const idx = {};
  header.forEach((h, i) => { const n = norm(h); for (const [k, al] of Object.entries(ALIASES)) if (idx[k] === undefined && al.includes(n)) idx[k] = i; });
  if (idx.name === undefined || idx.price === undefined) {
    throw new AppError('The first row must be a header containing at least "name" and "price" columns. Use "Download template" for an example.');
  }
  return idx;
}

const money = (v, label) => {
  const m = Money.parse(v.replace(/[₹$€£,\s]|rs\.?|inr/gi, ''));
  if (m == null) throw new AppError(`${label} "${v}" is not a valid amount.`);
  return Money.toInput(m);
};
const whole = (v, label) => {
  if (!/^-?\d+(\.0+)?$/.test(v)) throw new AppError(`${label} "${v}" must be a whole number.`);
  return parseInt(v, 10);
};
const flag = (v) => {
  const s = v.toLowerCase();
  if (['1', 'yes', 'y', 'true', 'active'].includes(s)) return 1;
  if (['0', 'no', 'n', 'false', 'inactive'].includes(s)) return 0;
  throw new AppError(`Active "${v}" must be yes or no.`);
};

function run(rows, user, dryRun) {
  if (!rows.length) throw new AppError('The file is empty.');
  const idx = mapHeader(rows[0]);
  const body = rows.slice(1);
  if (!body.length) throw new AppError('The file has a header but no product rows.');
  if (body.length > MAX_ROWS) throw new AppError(`Too many rows (${body.length}). Import at most ${MAX_ROWS} per file.`);
  const d = db.get();
  const find = d.prepare('SELECT * FROM products WHERE code = ? COLLATE NOCASE');
  const res = { total: body.length, created: 0, updated: 0, failed: 0, errors: [], columns: Object.keys(idx) };
  const seen = new Set();
  const ROLLBACK = new Error('rollback');
  const cellOf = (r, k) => (idx[k] === undefined ? '' : String(r[idx[k]] == null ? '' : r[idx[k]]).trim());

  try {
    d.transaction(() => {
      body.forEach((r, i) => {
        const line = i + 2;
        try {
          const code = cellOf(r, 'code');
          if (/^\d+(\.\d+)?e\+?\d+$/i.test(code)) throw new AppError(`Code "${code}" looks like scientific notation. In Excel, format the code column as Text before saving.`);
          if (code) {
            const key = code.toLowerCase();
            if (seen.has(key)) throw new AppError(`Code "${code}" appears more than once in the file.`);
            seen.add(key);
          }
          const ex = code ? find.get(code) : null;
          const data = ex
            ? { name: ex.name, code: ex.code, category: ex.category, price: Money.toInput(ex.price), cost: ex.cost == null ? '' : Money.toInput(ex.cost), stock: ex.stock, low_stock: ex.low_stock, active: ex.active }
            : { name: '', code, category: '', price: '', cost: '', stock: 0, low_stock: 5, active: 1 };
          const name = cellOf(r, 'name'); if (name) data.name = name;
          if (!data.name) throw new AppError('Name is missing.');
          const cat = cellOf(r, 'category'); if (cat) data.category = cat;
          const pr = cellOf(r, 'price'); if (pr) data.price = money(pr, 'Price');
          if (!data.price && data.price !== 0) throw new AppError('Price is missing.');
          const co = cellOf(r, 'cost'); if (co) data.cost = money(co, 'Cost');
          const st = cellOf(r, 'stock'); if (st) data.stock = whole(st, 'Stock');
          const ls = cellOf(r, 'low_stock'); if (ls) data.low_stock = whole(ls, 'Low-stock threshold');
          const ac = cellOf(r, 'active'); if (ac) data.active = flag(ac);
          if (ex) { Products.update(ex.id, data, user, 'Bulk import'); res.updated++; } else { Products.create(data, user); res.created++; }
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
          res.failed++;
          if (res.errors.length < 200) res.errors.push({ row: line, name: cellOf(r, 'name'), message: e.message });
        }
      });
      if (dryRun) throw ROLLBACK;
    })();
  } catch (e) { if (e !== ROLLBACK) throw e; }
  return res;
}

module.exports = { parseCsv, run, TEMPLATE, MAX_ROWS };
