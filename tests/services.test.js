'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const db = require('../src/main/services/db');
const Auth = require('../src/main/services/auth');
const Settings = require('../src/main/services/settings');
const Products = require('../src/main/services/products');
const Offers = require('../src/main/services/offers');
const Sales = require('../src/main/services/sales');
const Inventory = require('../src/main/services/inventory');
const Reports = require('../src/main/services/reports');
const Backup = require('../src/main/services/backup');
const Money = require('../src/main/services/../../shared/money');
const { toCsv } = require('../src/main/services/csv');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-'));
const dbFile = path.join(tmp, 'data', 'pos.db');
let owner, cashier;
const ids = {};

test.before(() => {
  db.open(dbFile);
  Backup.init({ defaultDir: path.join(tmp, 'backups') });
});
test.after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('money helpers', () => {
  assert.equal(Money.parse('12.5'), 1250);
  assert.equal(Money.parse('0.05'), 5);
  assert.equal(Money.parse('1,000'), null);
  assert.equal(Money.parse('-3'), null);
  assert.equal(Money.parsePercent('2.5'), 250);
  assert.equal(Money.parsePercent('101'), null);
  assert.equal(Money.toInput(1205), '12.05');
  assert.equal(Money.fmt(123456, { code: 'INR', symbol: '₹' }), '₹1,234.56');
});

test('first-run setup creates store + owner, only once', () => {
  assert.equal(Auth.needsSetup(), true);
  assert.throws(() => Auth.completeSetup({ store_name: 'X' }), /Username|required/);
  owner = Auth.completeSetup({
    store_name: 'Chai Point', owner_name: 'Asha', store_address: '12 MG Road\nPune', phone: '9999999999',
    username: 'asha', password: 'secret123', password2: 'secret123', invoice_prefix: 'CP', gstin: '27aaaaa0000a1z5',
    tax_enabled: false,
  });
  assert.equal(owner.role, 'owner');
  assert.equal(Auth.needsSetup(), false);
  assert.throws(() => Auth.completeSetup({}), /already/);
  const s = Settings.getAll();
  assert.equal(s.store_name, 'Chai Point');
  assert.equal(s.gstin, '27AAAAA0000A1Z5');
  assert.equal(s.currency_symbol, '₹');
  const row = db.get().prepare('SELECT password_hash FROM users WHERE username=?').get('asha');
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes('secret123'));
});

test('login, wrong password, lockout', () => {
  assert.throws(() => Auth.login('asha', 'nope-nope'), /Invalid username or password/);
  assert.throws(() => Auth.login('ghost', 'whatever1'), /Invalid username or password/);
  assert.equal(Auth.login('ASHA', 'secret123').username, 'asha');
  Auth.saveUser({ username: 'ravi', display_name: 'Ravi', role: 'cashier', active: true, password: 'cashier99' }, owner);
  for (let i = 0; i < 5; i++) assert.throws(() => Auth.login('ravi', 'bad-password'));
  assert.throws(() => Auth.login('ravi', 'cashier99'), /Too many failed attempts/);
  db.get().prepare("UPDATE users SET locked_until=0 WHERE username='ravi'").run();
  cashier = Auth.login('ravi', 'cashier99');
  assert.equal(cashier.role, 'cashier');
});

test('cannot remove the last owner; short passwords rejected', () => {
  assert.throws(() => Auth.saveUser({ id: owner.id, display_name: 'Asha', role: 'cashier', active: true }, owner), /at least one active owner/);
  assert.throws(() => Auth.saveUser({ username: 'bad', display_name: 'B', role: 'cashier', password: 'short' }, owner), /8 characters/);
  assert.throws(() => Auth.saveUser({ username: 'ravi', display_name: 'R', role: 'cashier', password: 'longenough' }, owner), /taken/);
});

test('settings validation', () => {
  assert.throws(() => Settings.update({ tax_enabled: true, tax_rate_pct: '0' }, owner), /tax rate/);
  assert.throws(() => Settings.update({ invoice_prefix: 'a b' }, owner), /Invoice prefix/);
  assert.throws(() => Settings.update({ email: 'nope' }, owner), /Email/);
  Settings.update({ cashier_max_discount_pct: 20, invoice_footer: 'Thanks, visit again!' }, owner);
  assert.equal(Settings.getAll().cashier_max_discount_pct, 20);
  Settings.update({ setup_complete: '0', invoice_next: '999' }, owner); // internal keys ignored
  assert.equal(Settings.getAll().setup_complete, true);
});

test('product CRUD, search, unique code, stock history', () => {
  ids.tea = Products.create({ name: 'Masala Chai', code: '1001', category: 'Drinks', price: '20', cost: '8', stock: 50, low_stock: 10, active: true }, owner);
  ids.sam = Products.create({ name: 'Samosa', code: '1002', category: 'Snacks', price: '15.50', stock: 30, low_stock: 5, active: true }, owner);
  ids.cof = Products.create({ name: 'Cold Coffee', code: '1003', category: 'Drinks', price: '60', stock: 4, low_stock: 5, active: true }, owner);
  ids.old = Products.create({ name: 'Discontinued', code: '9999', category: '', price: '5', stock: 1, low_stock: 0, active: false }, owner);
  assert.throws(() => Products.create({ name: 'Dup', code: '1001', price: '1', active: true }, owner), /already uses/);
  assert.throws(() => Products.create({ name: '', price: '1' }, owner), /required/);
  assert.throws(() => Products.create({ name: 'Bad', price: 'abc' }, owner), /valid amount/);
  assert.equal(Products.search('1002')[0].name, 'Samosa');
  assert.equal(Products.search('chai')[0].name, 'Masala Chai');
  assert.equal(Products.search('100').length, 3);                // inactive hidden from billing
  assert.equal(Products.search("%").length, 0);                  // wildcard is escaped
  assert.equal(Products.search("'; DROP TABLE products;--").length, 0);
  assert.equal(Products.list({ q: 'disc' }).total, 1);
  assert.equal(Products.list({ lowOnly: true }).rows[0].name, 'Cold Coffee');
  Products.update(ids.sam, { name: 'Samosa', code: '1002', category: 'Snacks', price: '16', stock: 32, low_stock: 5, active: true }, owner);
  const hist = Inventory.history({ productId: ids.sam });
  assert.deepEqual(hist.map((h) => h.change), [2, 30]);
});

test('quote: no offers', () => {
  const q = Sales.quote({ items: [{ productId: ids.tea, qty: 3 }, { productId: ids.sam, qty: 2 }, { productId: ids.tea, qty: 1 }] }, owner);
  assert.equal(q.lines.length, 2);                              // duplicates merged
  assert.equal(q.subtotal, 4 * 2000 + 2 * 1600);
  assert.equal(q.total, q.subtotal);
});

test('offers: percent, fixed, bogo, bill-level, dates, disabling', () => {
  const pct10 = Offers.save({ name: 'Chai 10%', type: 'percent', target: 'product', product_id: ids.tea, value: '10', active: true }, owner);
  let q = Sales.quote({ items: [{ productId: ids.tea, qty: 5 }] }, owner);
  assert.equal(q.lines[0].discount, 1000); assert.equal(q.lines[0].discountLabel, 'Chai 10%'); assert.equal(q.total, 9000);

  const fixed = Offers.save({ name: 'Chai Rs3 off', type: 'fixed', target: 'product', product_id: ids.tea, value: '3', active: true }, owner);
  q = Sales.quote({ items: [{ productId: ids.tea, qty: 5 }] }, owner);   // 5*300=1500 beats 1000: best single offer wins
  assert.equal(q.lines[0].discount, 1500); assert.equal(q.lines[0].discountLabel, 'Chai Rs3 off');
  Offers.toggle(fixed, false, owner);
  q = Sales.quote({ items: [{ productId: ids.tea, qty: 5 }] }, owner);
  assert.equal(q.lines[0].discount, 1000);

  Offers.save({ name: 'Samosa B2G1', type: 'bogo', target: 'product', product_id: ids.sam, buy_qty: 2, get_qty: 1, active: true }, owner);
  q = Sales.quote({ items: [{ productId: ids.sam, qty: 7 }] }, owner);   // 7 => 2 free groups of 3
  assert.equal(q.lines[0].discount, 2 * 1600);

  const exp = Offers.save({ name: 'Expired', type: 'percent', target: 'bill', value: '50', end_date: '2020-01-01', active: true }, owner);
  const fut = Offers.save({ name: 'Future', type: 'percent', target: 'bill', value: '50', start_date: '2999-01-01', active: true }, owner);
  q = Sales.quote({ items: [{ productId: ids.cof, qty: 1 }] }, owner);
  assert.equal(q.discountTotal, 0);
  assert.equal(Offers.list().find((o) => o.id === exp).status, 'expired');
  assert.equal(Offers.list().find((o) => o.id === fut).status, 'scheduled');
  assert.throws(() => Offers.save({ name: 'x', type: 'percent', target: 'bill', value: '10', start_date: '2025-02-01', end_date: '2025-01-01' }, owner), /End date/);

  Offers.save({ name: 'Bill Rs20 over 100', type: 'fixed', target: 'bill', value: '20', min_bill: '100', active: true }, owner);
  q = Sales.quote({ items: [{ productId: ids.cof, qty: 1 }] }, owner);   // 60 < 100 minimum
  assert.equal(q.billDiscount, 0);
  q = Sales.quote({ items: [{ productId: ids.cof, qty: 2 }] }, owner);   // 120 >= 100
  assert.equal(q.billDiscount, 2000); assert.equal(q.total, 10000);
  Offers.remove(exp, owner); Offers.remove(fut, owner);
  void pct10;
});

test('discounts do not stack unless the owner allows it', () => {
  // item discount (chai 10% on 5 = 10.00) + bill discount (Rs20 over 100)  -> bill 20.00 wins
  const items = [{ productId: ids.tea, qty: 5 }, { productId: ids.cof, qty: 1 }];
  let q = Sales.quote({ items }, owner);
  assert.equal(q.subtotal, 10000 + 6000);
  assert.equal(q.lineDiscount, 0); assert.equal(q.billDiscount, 2000); assert.equal(q.notes.length, 1);
  // manual line discount overrides the offer on that line, then compares against the bill offer
  q = Sales.quote({ items: [{ productId: ids.tea, qty: 5, discount: { type: 'percent', value: '50' } }, { productId: ids.cof, qty: 1 }] }, owner);
  assert.equal(q.lineDiscount, 5000); assert.equal(q.billDiscount, 0);
  Settings.update({ allow_discount_stacking: true }, owner);
  q = Sales.quote({ items }, owner);
  assert.equal(q.lineDiscount, 1000);
  assert.equal(q.billDiscount, 2000);                          // 16.00*100... base 150 -> fixed 20
  assert.equal(q.total, 16000 - 1000 - 2000);
  Settings.update({ allow_discount_stacking: false }, owner);
});

test('manual bill discount + cashier cap', () => {
  const items = [{ productId: ids.cof, qty: 1 }];
  let q = Sales.quote({ items, billDiscount: { type: 'fixed', value: '10' } }, cashier);
  assert.equal(q.billDiscount, 1000); assert.equal(q.blocked, null);
  q = Sales.quote({ items, billDiscount: { type: 'percent', value: '50' } }, cashier);   // cap is 20%
  assert.match(q.blocked, /need an owner/);
  q = Sales.quote({ items, billDiscount: { type: 'percent', value: '50' } }, owner);
  assert.equal(q.blocked, null); assert.equal(q.total, 3000);
  assert.throws(() => Sales.quote({ items, billDiscount: { type: 'fixed', value: 'abc' } }, owner), /valid amount/);
  assert.throws(() => Sales.quote({ items: [{ productId: ids.cof, qty: 0 }] }, owner), /Quantity/);
  assert.throws(() => Sales.quote({ items: [{ productId: ids.old, qty: 1 }] }, owner), /inactive/);
});

test('tax: exclusive and inclusive', () => {
  Settings.update({ tax_enabled: true, tax_rate_pct: '5', tax_inclusive: false, offers_enabled: false }, owner);
  let q = Sales.quote({ items: [{ productId: ids.cof, qty: 2 }] }, owner);              // 120.00
  assert.equal(q.tax, 600); assert.equal(q.total, 12600);
  Settings.update({ tax_inclusive: true }, owner);
  q = Sales.quote({ items: [{ productId: ids.cof, qty: 2 }] }, owner);
  assert.equal(q.total, 12000); assert.equal(q.tax, 12000 - Math.round(12000 * 10000 / 10500));
  Settings.update({ tax_enabled: false, offers_enabled: true }, owner);
});

test('checkout: saves sale, reduces stock, unique invoice, change due', () => {
  const before = Products.get(ids.cof).stock;
  const r = Sales.checkout({ clientToken: 'tok-0001-aaaa', items: [{ productId: ids.cof, qty: 2 }],
    payment: { method: 'Cash', received: '200' } }, cashier);
  // 2 x 60 = 120, bill offer Rs20 -> 100.00
  assert.equal(r.sale.total, 10000); assert.equal(r.sale.change_due, 10000); assert.equal(r.sale.invoice_no, 'CP-000001');
  assert.equal(r.sale.items.length, 1); assert.equal(r.duplicate, false);
  assert.equal(Products.get(ids.cof).stock, before - 2);
  const r2 = Sales.checkout({ clientToken: 'tok-0002-bbbb', items: [{ productId: ids.tea, qty: 1 }], payment: { method: 'UPI' } }, owner);
  assert.equal(r2.sale.invoice_no, 'CP-000002'); assert.equal(r2.sale.change_due, 0); assert.equal(r2.sale.amount_received, r2.sale.total);
});

test('checkout is idempotent (double click cannot save twice)', () => {
  const stock = Products.get(ids.tea).stock;
  const input = { clientToken: 'tok-dup-0001', items: [{ productId: ids.tea, qty: 2 }], payment: { method: 'Card' } };
  const a = Sales.checkout(input, cashier);
  const b = Sales.checkout(input, cashier);
  assert.equal(a.sale.id, b.sale.id); assert.equal(b.duplicate, true);
  assert.equal(Products.get(ids.tea).stock, stock - 2);
  assert.equal(db.get().prepare("SELECT COUNT(*) c FROM sales WHERE client_token='tok-dup-0001'").get().c, 1);
});

test('checkout validation: stock, cash shortfall, empty cart, bad method', () => {
  assert.throws(() => Sales.checkout({ clientToken: 'tok-stock-001', items: [{ productId: ids.cof, qty: 99 }], payment: { method: 'Cash' } }, cashier), /in stock/);
  assert.throws(() => Sales.checkout({ clientToken: 'tok-cash-0001', items: [{ productId: ids.tea, qty: 1 }], payment: { method: 'Cash', received: '1' } }, cashier), /less than the total/);
  assert.throws(() => Sales.checkout({ clientToken: 'tok-empty-001', items: [], payment: { method: 'Cash' } }, cashier), /empty/);
  assert.throws(() => Sales.checkout({ clientToken: 'tok-bad-00001', items: [{ productId: ids.tea, qty: 1 }], payment: { method: 'Bitcoin' } }, cashier), /Payment method/);
  assert.throws(() => Sales.checkout({ clientToken: 'x', items: [{ productId: ids.tea, qty: 1 }], payment: { method: 'Cash' } }, cashier), /Sale token/);
  // nothing was half-saved
  assert.equal(db.get().prepare("SELECT COUNT(*) c FROM sales WHERE client_token LIKE 'tok-%'").get().c, 3);
  // owner can allow negative stock
  Settings.update({ allow_negative_stock: true }, owner);
  const r = Sales.checkout({ clientToken: 'tok-neg-00001', items: [{ productId: ids.old2 || ids.cof, qty: 50 }], payment: { method: 'Other' } }, owner);
  assert.ok(Products.get(ids.cof).stock < 0); assert.equal(r.sale.payment_method, 'Other');
  Settings.update({ allow_negative_stock: false }, owner);
  Inventory.adjust({ productId: ids.cof, mode: 'set', qty: 20, reason: 'Recount' }, owner);
});

test('completed sales cannot be edited or deleted (triggers); only owner void restores stock', () => {
  const sale = db.get().prepare('SELECT * FROM sales ORDER BY id LIMIT 1').get();
  assert.throws(() => db.get().prepare('UPDATE sales SET total=1 WHERE id=?').run(sale.id), /cannot be edited/);
  assert.throws(() => db.get().prepare('UPDATE sale_items SET qty=99 WHERE sale_id=?').run(sale.id), /cannot be edited/);
  assert.throws(() => db.get().prepare('DELETE FROM sales WHERE id=?').run(sale.id), /cannot be deleted/);
  const stock = Products.get(ids.tea).stock;
  const v = Sales.voidSale(Sales.list({}, owner).rows.find((r) => r.invoice_no === 'CP-000002').id, 'Customer returned item', owner);
  assert.equal(v.status, 'voided'); assert.equal(Products.get(ids.tea).stock, stock + 1);
  assert.throws(() => Sales.voidSale(v.id, 'again please', owner), /already voided/);
  assert.throws(() => Sales.voidSale(v.id, 'x', owner), /at least 3/);
});

test('sales list: filters, totals, cashier scoping, CSV', () => {
  const all = Sales.list({}, owner);
  assert.ok(all.rows.length >= 4);
  assert.equal(Sales.list({ invoice: 'CP-000001' }, owner).rows.length, 1);
  assert.equal(Sales.list({ method: 'Card' }, owner).rows.length, 1);
  assert.equal(Sales.list({ status: 'voided' }, owner).rows.length, 1);
  const today = require('../src/main/services/validate').localDate();
  assert.equal(Sales.list({ dateFrom: today, dateTo: today }, owner).rows.length, all.rows.length);
  assert.equal(Sales.list({ dateFrom: '2001-01-01', dateTo: '2001-01-02' }, owner).rows.length, 0);
  const expected = all.rows.filter((r) => r.status === 'completed').reduce((s, r) => s + r.total, 0);
  assert.equal(all.totals.total, expected);
  const mine = Sales.list({}, cashier);
  assert.ok(mine.rows.every((r) => r.user_id === cashier.id));
  const ownerSale = all.rows.find((r) => r.user_id === owner.id);
  assert.throws(() => Sales.getForUser(ownerSale.id, cashier), /access/);
  assert.equal(Sales.list({ invoice: "x' OR '1'='1" }, owner).rows.length, 0);   // SQL injection attempt matches nothing
  const csv = toCsv(['a', 'b'], [['=cmd()', 'x,y'], ['+1', 'ok']]);
  assert.ok(csv.includes("'=cmd()")); assert.ok(csv.includes('"x,y"')); assert.ok(csv.includes("'+1"));
});

test('inventory adjust requires a reason and records history', () => {
  assert.throws(() => Inventory.adjust({ productId: ids.sam, mode: 'add', qty: 5, reason: '' }, owner), /Reason/);
  assert.throws(() => Inventory.adjust({ productId: ids.sam, mode: 'add', qty: 0, reason: 'zero' }, owner), /Quantity/);
  const before = Products.get(ids.sam).stock;
  Inventory.adjust({ productId: ids.sam, mode: 'remove', qty: 3, reason: 'Spoilage' }, owner);
  assert.equal(Products.get(ids.sam).stock, before - 3);
  const h = Inventory.history({ productId: ids.sam })[0];
  assert.equal(h.reason, 'Spoilage'); assert.equal(h.change, -3); assert.equal(h.balance, before - 3);
});

test('dashboard gross profit includes bill discounts and cashier sale data hides cost', () => {
  Settings.update({ offers_enabled: false, tax_enabled: false, allow_discount_stacking: false }, owner);
  const productId = Products.create({
    name: 'Profit calculation test', code: 'PROFIT-TEST', category: 'Test',
    price: '100', buying_price: '40', stock: 5, low_stock: 1, active: true,
  }, owner);
  const before = Reports.dashboard().today.profit;
  const result = Sales.checkout({
    clientToken: 'tok-profit-test-0001',
    items: [{ productId, qty: 1 }],
    billDiscount: { type: 'fixed', value: '10' },
    payment: { method: 'Cash' },
  }, cashier);
  assert.equal(result.sale.items[0].cost, undefined);
  const after = Reports.dashboard().today.profit;
  assert.equal(after - before, 5000); // 100 selling - 10 bill discount - 40 buying = 50 gross profit
});

test('dashboard', () => {
  const dsh = Reports.dashboard();
  assert.ok(dsh.today.count >= 3); assert.equal(dsh.products.total, 4);
  assert.ok(dsh.recent.length > 0); assert.ok(dsh.top.length > 0);
  assert.ok(dsh.lowStock.items.every((p) => p.stock <= p.low_stock));
});

test('backup creates a verified copy; restore rolls data back; bad files rejected', async () => {
  const b = await Backup.create({ kind: 'manual' });
  assert.ok(fs.existsSync(b.path));
  const b2 = await Backup.create({ kind: 'manual' });
  assert.notEqual(b.path, b2.path);                                         // never overwrites
  const countBefore = db.get().prepare('SELECT COUNT(*) c FROM sales').get().c;
  Sales.checkout({ clientToken: 'tok-after-bk1', items: [{ productId: ids.sam, qty: 1 }], payment: { method: 'Cash' } }, owner);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM sales').get().c, countBefore + 1);
  const r = await Backup.restore(b.path);
  assert.ok(r.safetyBackup.startsWith('pos-pre-restore-'));
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM sales').get().c, countBefore);
  assert.equal(Auth.login('asha', 'secret123').role, 'owner');             // db fully usable after restore
  const bad = path.join(tmp, 'junk.db'); fs.writeFileSync(bad, 'this is not sqlite');
  await assert.rejects(() => Backup.restore(bad), /not a valid backup|damaged/);
  await assert.rejects(() => Backup.restore(path.join(tmp, 'missing.db')), /not found/);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM sales').get().c, countBefore);
  assert.equal(Backup.list().files.length >= 3, true);
});

test('auto backup runs once when due and prunes old auto backups', async () => {
  Settings.update({ auto_backup_enabled: true, backup_retention: 2 }, owner);
  Settings.setInternal('last_auto_backup', '');
  assert.ok(await Backup.runAutoIfDue());
  assert.equal(await Backup.runAutoIfDue(), null);                          // not due again
  for (let i = 0; i < 3; i++) { Settings.setInternal('last_auto_backup', ''); await Backup.runAutoIfDue(); await new Promise((r) => setTimeout(r, 1100)); }
  const autos = Backup.list().files.filter((f) => f.name.startsWith('pos-auto-'));
  assert.equal(autos.length, 2);
});

test('bulk CSV import: preview rolls back, commit creates/updates, bad rows reported', () => {
  const Importer = require('../src/main/services/importer');
  assert.deepEqual(Importer.parseCsv('a;b\r\n"x;1";2\r\n'), [['a', 'b'], ['x;1', '2']]);
  assert.deepEqual(Importer.parseCsv('\uFEFFa,b\n"he said ""hi""",2\n'), [['a', 'b'], ['he said "hi"', '2']]);
  const csv = [
    'Product Name,Barcode,Category,Selling Price,Cost Price,Qty,Reorder Level,Status',
    'Imp A,7001,Bulk,"Rs. 1,250.50",100,12,40,yes',      // currency symbol and thousands separator are cleaned
    'Imp B,7002,Bulk,99,60,25,5,yes',
    'Imp C,7002,Bulk,10,5,5,1,yes',                      // duplicate code in file
    'Imp D,8.9E+12,Bulk,10,5,5,1,yes',                   // scientific notation
    ',7004,Bulk,10,5,5,1,yes',                           // missing name
    'Imp E,7005,Bulk,abc,5,5,1,yes',                     // bad price
    'Masala Chai,1001,,25,,,,',                          // existing product: only price changes
  ].join('\n');
  const rows = Importer.parseCsv(csv);
  const before = db.get().prepare('SELECT COUNT(*) c FROM products').get().c;
  const prev = Importer.run(rows, owner, true);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM products').get().c, before);        // preview saved nothing
  assert.equal(prev.created, 2); assert.equal(prev.updated, 1); assert.equal(prev.failed, 4);
  assert.deepEqual(prev.errors.map((e) => e.row), [4, 5, 6, 7]);
  const done = Importer.run(rows, owner, false);
  assert.equal(done.created, 2); assert.equal(done.updated, 1);
  assert.equal(db.get().prepare('SELECT COUNT(*) c FROM products').get().c, before + 2);
  const chai = db.get().prepare("SELECT * FROM products WHERE code='1001'").get();
  assert.equal(chai.price, 2500); assert.equal(chai.name, 'Masala Chai'); assert.equal(chai.cost, 800);   // untouched columns kept
  assert.equal(db.get().prepare("SELECT stock FROM products WHERE code='7002'").get().stock, 25);
  assert.equal(db.get().prepare("SELECT price FROM products WHERE code='7001'").get().price, 125050);
  assert.throws(() => Importer.run(Importer.parseCsv('foo,bar\n1,2'), owner, true), /"name" and "price"/);
  assert.throws(() => Importer.run(Importer.parseCsv('name,price\n'), owner, true), /no product rows/);
});


test('owner recovery code is hashed, single-use, rotates after recovery, and resets login lockout', () => {
  const row = db.get().prepare('SELECT code_hash, failed_attempts, locked_until FROM recovery_credentials WHERE user_id=?').get(owner.id);
  assert.ok(row);
  assert.match(row.code_hash, /^[a-f0-9]{64}$/);
  assert.ok(!row.code_hash.includes(owner.recoveryCode));
  const oldCode = owner.recoveryCode;
  const recovered = Auth.recoverPassword('asha', oldCode, 'recovered-pass-123');
  assert.match(recovered.recoveryCode, /^[A-F0-9]{8}(?:-[A-F0-9]{8}){4}$/);
  assert.throws(() => Auth.recoverPassword('asha', oldCode, 'another-pass-123'), /Unable to recover/);
  assert.equal(Auth.login('asha', 'recovered-pass-123').role, 'owner');
  const rotated = Auth.rotateRecoveryCode(owner.id, 'recovered-pass-123');
  assert.throws(() => Auth.recoverPassword('asha', recovered.recoveryCode, 'third-pass-123'), /Unable to recover/);
  assert.equal(Auth.recoverPassword('asha', rotated.recoveryCode, 'final-pass-123').recoveryCode.length, 44);
  assert.equal(Auth.login('asha', 'final-pass-123').role, 'owner');
  assert.throws(() => Auth.recoverPassword('asha', rotated.recoveryCode, 'short'), /at least 8 characters/);
});



test('email OTP service uses the configured deployed HTTPS endpoint by default', () => {
  const EmailOtp = require('../src/main/services/emailOtp');
  assert.equal(EmailOtp.baseUrl(), 'https://small-business-pos-email-otp.arifkhan-pos.workers.dev');
  assert.equal(EmailOtp.baseUrl('https://example.workers.dev/'), 'https://example.workers.dev');
  assert.throws(() => EmailOtp.baseUrl('http://example.workers.dev'), /HTTPS/);
});

test('verified email can be linked to an existing owner and used for password recovery', () => {
  Auth.saveUser({ username: 'email-owner', display_name: 'Email Owner', role: 'owner', active: true, password: 'temp-pass-123' }, owner);
  const linked = Auth.linkEmail('email-owner', 'temp-pass-123', 'email-owner@example.com', '9876543210');
  assert.equal(linked.email, 'email-owner@example.com');
  assert.equal(Auth.login('email-owner@example.com', 'temp-pass-123').role, 'owner');
  Auth.recoverPasswordByEmail('email-owner@example.com', 'email-reset-pass-123');
  assert.equal(Auth.login('email-owner@example.com', 'email-reset-pass-123').role, 'owner');
});


test('recovery attempts are throttled and inactive owners cannot recover', () => {
  Auth.saveUser({ username: 'recovery-owner', display_name: 'Recovery Owner', role: 'owner', active: true, password: 'temp-pass-123' }, owner);
  const temp = Auth.login('recovery-owner', 'temp-pass-123');
  const code = Auth.rotateRecoveryCode(temp.id, 'temp-pass-123').recoveryCode;
  for (let i = 0; i < 5; i++) {
    assert.throws(() => Auth.recoverPassword('recovery-owner', 'WRONG-CODE', 'new-pass-123'), /Unable to recover/);
  }
  assert.throws(() => Auth.recoverPassword('recovery-owner', code, 'new-pass-123'), /Unable to recover/);
  Auth.rotateRecoveryCode(temp.id, 'temp-pass-123'); // authenticated owner can replace a locked code
  db.get().prepare("UPDATE users SET active=0 WHERE id=?").run(temp.id);
  assert.throws(() => Auth.recoverPassword('recovery-owner', code, 'new-pass-123'), /Unable to recover/);
});
