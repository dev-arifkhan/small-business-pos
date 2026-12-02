'use strict';
// Fills a DEMO database with realistic bulk data so you can test speed and screens without typing.
// Usage: npm run seed            (3,000 products, 15,000 sales over 90 days)
//        node scripts/seed.js --products 20000 --sales 100000 --days 365
// Demo data lives in ./demo-data (never your real %APPDATA% data). Login: admin / admin12345, cashier / cashier123
const fs = require('fs');
const path = require('path');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? Number(process.argv[i + 1]) : d; };
const PRODUCTS = arg('products', 3000), SALES = arg('sales', 15000), DAYS = arg('days', 90);
const dir = path.resolve(__dirname, '..', 'demo-data');
fs.rmSync(dir, { recursive: true, force: true });

const db = require('../src/main/services/db');
const Auth = require('../src/main/services/auth');
const Settings = require('../src/main/services/settings');
const Products = require('../src/main/services/products');
const Offers = require('../src/main/services/offers');
const Sales = require('../src/main/services/sales');
const Reports = require('../src/main/services/reports');
const Backup = require('../src/main/services/backup');

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (arr) => arr[rnd(0, arr.length - 1)];
const time = (label, fn) => { const t = process.hrtime.bigint(); const r = fn(); console.log(`  ${label}: ${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(1)} ms`); return r; };

db.open(path.join(dir, 'data', 'pos.db'));
Backup.init({ defaultDir: path.join(dir, 'backups') });
const owner = Auth.completeSetup({ store_name: 'Demo Store', owner_name: 'Demo Owner', store_address: '12 Market Road\nPune 411001', phone: '9876543210',
  username: 'admin', password: 'admin12345', password2: 'admin12345', invoice_prefix: 'INV', tax_enabled: true, tax_name: 'GST', tax_rate_pct: '5', tax_inclusive: true });
Auth.saveUser({ username: 'cashier', display_name: 'Demo Cashier', role: 'cashier', active: true, password: 'cashier123' }, owner);
const users = db.get().prepare('SELECT id, display_name FROM users').all();

const cats = { Grocery: ['Rice', 'Atta', 'Dal', 'Sugar', 'Salt', 'Oil', 'Tea', 'Coffee', 'Biscuits', 'Noodles'], Dairy: ['Milk', 'Curd', 'Paneer', 'Butter', 'Cheese', 'Ghee'],
  Snacks: ['Chips', 'Namkeen', 'Samosa', 'Cookies', 'Popcorn'], Beverages: ['Cola', 'Juice', 'Water', 'Lassi', 'Cold Coffee'], Household: ['Soap', 'Detergent', 'Brush', 'Cleaner', 'Tissue'] };
const brands = ['Fresh', 'Royal', 'Daily', 'Premium', 'Value', 'Classic', 'Organic', 'Super', 'Golden', 'Happy'];
const sizes = ['100g', '250g', '500g', '1kg', '2kg', '200ml', '500ml', '1L', 'Pack of 6', 'Single'];

console.log(`Creating ${PRODUCTS} products…`);
const d = db.get();
const stockById = new Map();
time('products', () => d.transaction(() => {
  for (let i = 0; i < PRODUCTS; i++) {
    const cat = pick(Object.keys(cats)); const item = pick(cats[cat]);
    const price = rnd(5, 900) * 100 + pick([0, 0, 50, 99]);
    const stock = Math.random() < 0.04 ? rnd(0, 4) : rnd(20, 600);
    const id = Products.create({ name: `${pick(brands)} ${item} ${pick(sizes)} #${i + 1}`, code: String(8901000000000 + i), category: cat,
      price: (price / 100).toFixed(2), cost: ((price * 0.7) / 100).toFixed(2), stock, low_stock: 10, active: Math.random() > 0.02 }, owner);
    stockById.set(id, stock);
  }
})());

console.log('Creating offers…');
const some = d.prepare('SELECT id FROM products WHERE active=1 LIMIT 40').all();
Offers.save({ name: 'Weekend 5% off bill', type: 'percent', target: 'bill', value: '5', min_bill: '500', active: true }, owner);
Offers.save({ name: 'Festival Rs50 off over 1500', type: 'fixed', target: 'bill', value: '50', min_bill: '1500', active: true }, owner);
for (let i = 0; i < 3; i++) Offers.save({ name: `Buy 2 Get 1 (item ${i + 1})`, type: 'bogo', target: 'product', product_id: some[i].id, buy_qty: 2, get_qty: 1, active: true }, owner);
Offers.save({ name: 'Old Diwali offer', type: 'percent', target: 'bill', value: '20', end_date: '2020-11-15', active: true }, owner);

console.log(`Creating ${SALES} sales over ${DAYS} days…`);
const prods = d.prepare('SELECT * FROM products WHERE active=1').all();
const stamps = Array.from({ length: SALES }, () => {
  const t = new Date(Date.now() - rnd(0, DAYS * 86400) * 1000); t.setHours(rnd(8, 21), rnd(0, 59), rnd(0, 59)); if (t > new Date()) t.setTime(Date.now() - 60000); return t.getTime();
}).sort((a, b) => a - b);
const insSale = d.prepare(`INSERT INTO sales(invoice_no,client_token,created_at,user_id,cashier_name,subtotal,line_discount,bill_discount,bill_discount_label,discount_total,tax_total,tax_name,tax_rate_bp,tax_inclusive,total,payment_method,amount_received,change_due,status)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const insItem = d.prepare('INSERT INTO sale_items(sale_id,product_id,name,code,qty,unit_price,gross,discount,discount_label,net,cost) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
const insMove = d.prepare('INSERT INTO stock_movements(product_id,change,balance,reason,ref,user_name,created_at) VALUES (?,?,?,?,?,?,?)');
const methods = ['Cash', 'Cash', 'Cash', 'UPI', 'UPI', 'Card', 'Other'];
let n = 0;
time('sales', () => d.transaction(() => {
  for (const ts of stamps) {
    const lines = []; const count = rnd(1, 6);
    for (let k = 0; k < count; k++) {
      const p = pick(prods); const have = stockById.get(p.id); if (have <= 0 || lines.some((l) => l.p.id === p.id)) continue;
      lines.push({ p, qty: Math.min(rnd(1, 4), have) });
    }
    if (!lines.length) continue;
    n++; const inv = `INV-${String(n).padStart(6, '0')}`; const iso = new Date(ts).toISOString();
    const subtotal = lines.reduce((s, l) => s + l.p.price * l.qty, 0);
    const bill = subtotal >= 150000 ? 5000 : subtotal >= 50000 ? Math.round(subtotal * 0.05) : 0;
    const total = subtotal - bill; const tax = total - Math.round(total * 10000 / 10500);
    const m = pick(methods); const recv = m === 'Cash' ? Math.ceil(total / 5000) * 5000 : total;
    const u = pick(users); const voided = Math.random() < 0.005;
    const id = Number(insSale.run(inv, `seed-${n}-${ts}`, iso, u.id, u.display_name, subtotal, 0, bill, bill ? 'Seed bill offer' : null, bill, tax, 'GST', 500, 1, total, m, recv, recv - total, 'completed').lastInsertRowid);
    for (const l of lines) {
      insItem.run(id, l.p.id, l.p.name, l.p.code, l.qty, l.p.price, l.p.price * l.qty, 0, null, l.p.price * l.qty, l.p.cost);
      const bal = stockById.get(l.p.id) - l.qty; stockById.set(l.p.id, bal);
      insMove.run(l.p.id, -l.qty, bal, 'Sale', inv, u.display_name, iso);
    }
    if (voided) d.prepare("UPDATE sales SET status='voided', void_reason='Seed: customer returned', voided_by='admin', voided_at=? WHERE id=?").run(iso, id);
  }
  const up = d.prepare('UPDATE products SET stock=? WHERE id=?');
  for (const [id, s] of stockById) up.run(s, id);
  Settings.setInternal('invoice_next', n + 1);
})());

console.log('\nSpeed check on the generated data:');
time('billing search "milk"', () => Products.search('milk'));
time('billing search by barcode', () => Products.search('8901000001234'));
time('product list page', () => Products.list({ q: 'rice', limit: 100 }));
time('dashboard', () => Reports.dashboard());
time('sales history (50 rows + totals)', () => Sales.list({ limit: 50 }, owner));
time('quote 6-item cart', () => Sales.quote({ items: prods.slice(0, 6).map((p) => ({ productId: p.id, qty: 2 })) }, owner));
const t0 = Date.now(); let ok = 0;
for (let i = 0; i < 200; i++) { try { Sales.checkout({ clientToken: `bench-${i}-${t0}`, items: [{ productId: prods[i + 50].id, qty: 1 }], payment: { method: 'UPI' } }, owner); ok++; } catch (_) { /* out of stock */ } }
console.log(`  200 live checkouts: ${Date.now() - t0} ms total (${ok} saved)`);
console.log(`\nDone. Database: ${db.filePath()} (${(fs.statSync(db.filePath()).size / 1048576).toFixed(1)} MB)`);
console.log('Start the demo app with:  npm run demo     Login: admin / admin12345   or   cashier / cashier123');
db.close();
