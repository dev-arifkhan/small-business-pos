'use strict';
// Single RPC entry point. Every call is checked here: channel must be registered, the sender must be
// our own UI, and the logged-in user's role (kept in this process, never sent by the UI) must be allowed.
const { ipcMain, dialog, app } = require('electron');
const fs = require('fs');
const path = require('path');

const db = require('./services/db');
const Auth = require('./services/auth');
const EmailOtp = require('./services/emailOtp');
const Settings = require('./services/settings');
const Products = require('./services/products');
const Offers = require('./services/offers');
const Sales = require('./services/sales');
const Inventory = require('./services/inventory');
const Reports = require('./services/reports');
const Backup = require('./services/backup');
const Audit = require('./services/audit');
const Money = require('../shared/money');
const { toCsv } = require('./services/csv');
const { AppError } = require('./services/errors');
const Printing = require('./print');
const Importer = require('./services/importer');
let pendingImport = null;

let current = null;          // the logged-in user (single window application)
let mainWindow = null;
let log = () => {};
let pendingAuthApiUrl = '';
const verifiedOtps = new Map();

const PUBLIC = 'public', ANY = 'any', OWNER = 'owner';
const H = {};
const def = (name, access, fn) => { H[name] = { access, fn }; };

// ---------- app / auth ----------
def('app:status', PUBLIC, () => ({
  setupComplete: !Auth.needsSetup(),
  storeName: Settings.getAll().store_name,
  user: current,
  settings: current ? Settings.getPublic() : null,
  version: app.getVersion(),
}));

async function pickImage() {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose store logo', properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const st = fs.statSync(r.filePaths[0]);
  if (st.size > 400 * 1024) throw new AppError('Logo must be smaller than 400 KB.');
  return Settings.logoToDataUrl(fs.readFileSync(r.filePaths[0]));
}

def('setup:pickLogo', PUBLIC, async () => {
  if (!Auth.needsSetup()) throw new AppError('Setup has already been completed.', 'FORBIDDEN');
  return { logo: await pickImage() };
});
def('auth:otp:send', PUBLIC, async (p) => {
  const apiUrl = EmailOtp.baseUrl(EmailOtp.DEFAULT_BASE_URL);
  const result = await EmailOtp.send(apiUrl, p.email, p.purpose);
  pendingAuthApiUrl = apiUrl;
  return result;
});
def('auth:otp:verify', PUBLIC, async (p) => {
  const apiUrl = EmailOtp.baseUrl(EmailOtp.DEFAULT_BASE_URL);
  const result = await EmailOtp.verify(apiUrl, p.email, p.purpose, p.code);
  verifiedOtps.set(`${p.purpose}:${String(p.email || '').trim().toLowerCase()}`, Date.now() + 5 * 60 * 1000);
  pendingAuthApiUrl = apiUrl;
  if (p.purpose === 'password_reset') Settings.setInternal('auth_api_url', apiUrl);
  return result;
});
def('setup:complete', PUBLIC, (p) => {
  const emailKey = `signup:${String(p.owner_email || '').trim().toLowerCase()}`;
  if (!(verifiedOtps.get(emailKey) > Date.now())) { verifiedOtps.delete(emailKey); throw new AppError('Verify the owner email address before completing setup.', 'EMAIL_NOT_VERIFIED'); }
  verifiedOtps.delete(emailKey);
  if (pendingAuthApiUrl) Settings.setInternal('auth_api_url', pendingAuthApiUrl);
  const result = Auth.completeSetup(p);
  const { recoveryCode, ...user } = result;
  current = user;
  return { user: current, settings: Settings.getPublic(), recoveryCode };
});
def('auth:register', PUBLIC, (p) => {
  const email = String(p && p.email || '').trim().toLowerCase();
  const key = `signup:${email}`;
  if (!(verifiedOtps.get(key) > Date.now())) { verifiedOtps.delete(key); throw new AppError('Verify your email address before creating an account.', 'EMAIL_NOT_VERIFIED'); }
  verifiedOtps.delete(key);
  Auth.registerCashier(p);
  current = Auth.login(email, p.password);
  return current;
});
def('auth:recover', PUBLIC, (p) => Auth.recoverPassword(p && p.username, p && p.recoveryCode, p && p.password));
def('auth:linkEmail', PUBLIC, (p) => {
  const email = String(p && p.email || '').trim().toLowerCase();
  const key = `link:${email}`;
  if (!(verifiedOtps.get(key) > Date.now())) { verifiedOtps.delete(key); throw new AppError('Verify this email address before linking it to your account.', 'EMAIL_NOT_VERIFIED'); }
  verifiedOtps.delete(key);
  Settings.setInternal('auth_api_url', pendingAuthApiUrl || EmailOtp.DEFAULT_BASE_URL);
  return Auth.linkEmail(p.username, p.password, email, p.mobile);
});
def('auth:emailReset', PUBLIC, (p) => {
  const email = String(p && p.email || '').trim().toLowerCase();
  const key = `password_reset:${email}`;
  if (!(verifiedOtps.get(key) > Date.now())) { verifiedOtps.delete(key); throw new AppError('Verify this email address before resetting the password.', 'EMAIL_NOT_VERIFIED'); }
  verifiedOtps.delete(key);
  return Auth.recoverPasswordByEmail(email, p.password);
});
def('auth:login', PUBLIC, (p) => {
  current = Auth.login(p && p.username, p && p.password);
  return { user: current, settings: Settings.getPublic() };
});
def('auth:logout', ANY, () => { Audit.log(current, 'auth.logout', null); current = null; return true; });
def('auth:changePassword', ANY, (p, u) => Auth.changePassword(u.id, p.current, p.next));
def('auth:rotateRecoveryCode', OWNER, (p, u) => Auth.rotateRecoveryCode(u.id, p.currentPassword));

// ---------- settings ----------
def('settings:public', ANY, () => Settings.getPublic());
def('settings:get', OWNER, () => ({ ...Settings.getAll(), logo: Settings.getLogo() }));
def('settings:update', OWNER, (p, u) => Settings.update(p, u));
def('settings:pickLogo', OWNER, async (p, u) => {
  const logo = await pickImage();
  if (logo) Settings.setLogo(logo, u);
  return { logo: logo || Settings.getLogo() };
});
def('settings:clearLogo', OWNER, (p, u) => { Settings.clearLogo(u); return true; });

// ---------- products ----------
def('products:search', ANY, (p) => Products.search(p && p.q));
def('products:list', OWNER, (p) => Products.list(p || {}));
def('products:get', OWNER, (p) => Products.get(p.id));
def('products:save', OWNER, (p, u) => (p.id ? Products.update(p.id, p, u) : Products.create(p, u)));
def('products:remove', OWNER, (p, u) => Products.remove(p.id, u));
def('products:categories', OWNER, () => Products.categories());
def('products:importTemplate', OWNER, async () => {
  const r = await dialog.showSaveDialog(mainWindow, { title: 'Save product import template', defaultPath: 'products-template.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return { saved: false };
  try { fs.writeFileSync(r.filePath, Importer.TEMPLATE, 'utf8'); } catch (e) { throw new AppError(`Could not save the file: ${e.message}`); }
  return { saved: true, path: r.filePath };
});
def('products:importPick', OWNER, async (p, u) => {
  const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a products CSV file', properties: ['openFile'], filters: [{ name: 'CSV / text', extensions: ['csv', 'txt'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  if (fs.statSync(file).size > 15 * 1024 * 1024) throw new AppError('That file is too large (limit 15 MB).');
  const rows = Importer.parseCsv(fs.readFileSync(file, 'utf8'));
  const result = Importer.run(rows, u, true);          // dry run: nothing is saved yet
  pendingImport = { rows };
  return { file: path.basename(file), ...result };
});
def('products:importCommit', OWNER, (p, u) => {
  if (!pendingImport) throw new AppError('Choose a file first.');
  const rows = pendingImport.rows; pendingImport = null;
  const result = Importer.run(rows, u, false);
  Audit.log(u, 'products.import', `${result.created} created, ${result.updated} updated, ${result.failed} skipped`);
  return result;
});


// ---------- offers ----------
def('offers:list', OWNER, () => Offers.list());
def('offers:save', OWNER, (p, u) => Offers.save(p, u));
def('offers:toggle', OWNER, (p, u) => Offers.toggle(p.id, p.active, u));
def('offers:remove', OWNER, (p, u) => Offers.remove(p.id, u));
def('offers:active', ANY, () => {
  const S = Settings.getAll();
  if (!S.offers_enabled) return [];
  const cur = { code: S.currency_code, symbol: S.currency_symbol };
  return Offers.activeNow().map((o) => ({ id: o.id, name: o.name, summary: Offers.describe(o, cur), end_date: o.end_date }));
});

// ---------- sales ----------
def('sales:quote', ANY, (p, u) => Sales.quote(p, u));
def('sales:checkout', ANY, (p, u) => Sales.checkout(p, u));
def('sales:list', ANY, (p, u) => Sales.list(p || {}, u));
def('sales:get', ANY, (p, u) => Sales.getForUser(p.id, u));
def('sales:void', OWNER, (p, u) => Sales.voidSale(p.id, p.reason, u));
def('sales:receiptHtml', ANY, (p, u) => Printing.receiptHtml(p.id, u).html);
def('sales:print', ANY, (p, u) => Printing.print(p.id, u));
def('sales:savePdf', ANY, (p, u) => Printing.savePdf(p.id, u, mainWindow));
def('sales:exportCsv', OWNER, async (p, u) => {
  const S = Settings.getAll();
  const rows = Sales.allForExport(p || {}, u);
  const mny = (v) => Money.toInput(v);
  const csv = toCsv(
    ['Invoice', 'Date', 'Time', 'Cashier', 'Items', 'Subtotal', 'Discount', 'Tax', 'Total', 'Payment', 'Received', 'Change', 'Status'],
    rows.map((r) => {
      const d = new Date(r.created_at); const p2 = (n) => String(n).padStart(2, '0');
      return [r.invoice_no, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, `${p2(d.getHours())}:${p2(d.getMinutes())}`,
        r.cashier_name, r.item_count, mny(r.subtotal), mny(r.discount_total), mny(r.tax_total), mny(r.total), r.payment_method,
        mny(r.amount_received), mny(r.change_due), r.status];
    }));
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export sales to CSV', defaultPath: `sales-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (res.canceled || !res.filePath) return { saved: false };
  try { fs.writeFileSync(res.filePath, csv, 'utf8'); } catch (e) { throw new AppError(`Could not save the file: ${e.message}`); }
  Audit.log(u, 'sales.export', `${rows.length} rows (${S.store_name})`);
  return { saved: true, path: res.filePath, count: rows.length };
});

// ---------- inventory / dashboard ----------
def('inventory:adjust', OWNER, (p, u) => Inventory.adjust(p, u));
def('inventory:history', OWNER, (p) => Inventory.history(p || {}));
def('dashboard:get', OWNER, () => Reports.dashboard());

// ---------- users ----------
def('users:list', OWNER, () => Auth.listUsers());
def('users:save', OWNER, (p, u) => Auth.saveUser(p, u));
def('users:resetPassword', OWNER, (p, u) => Auth.resetPassword(p.id, p.password, u));

// ---------- backup / restore ----------
def('backup:list', OWNER, () => Backup.list());
def('backup:run', OWNER, async (p, u) => { const r = await Backup.create({ kind: 'manual' }); Audit.log(u, 'backup.manual', r.name); return r; });
def('backup:runCustom', OWNER, async (p, u) => {
  const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a folder for the backup', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const b = await Backup.create({ dir: r.filePaths[0], kind: 'manual' });
  Audit.log(u, 'backup.manual', b.path);
  return b;
});
def('backup:chooseDir', OWNER, async (p, u) => {
  const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose the backup folder', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = r.filePaths[0];
  try { const t = path.join(dir, '.pos-write-test'); fs.writeFileSync(t, 'x'); fs.unlinkSync(t); }
  catch (e) { throw new AppError(`That folder is not writable: ${e.message}`); }
  Settings.setInternal('backup_dir', dir);
  Audit.log(u, 'backup.folder', dir);
  return Backup.list();
});
def('backup:resetDir', OWNER, () => { Settings.setInternal('backup_dir', ''); return Backup.list(); });

async function confirmRestore(file) {
  const r = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['Cancel', 'Restore'], defaultId: 0, cancelId: 0, noLink: true,
    title: 'Restore backup',
    message: `Restore data from "${path.basename(file)}"?`,
    detail: 'All current products, sales and users will be replaced by the contents of this backup. A safety copy of your current data is saved first. You will be signed out afterwards.',
  });
  return r.response === 1;
}

async function doRestore(file, u) {
  if (!(await confirmRestore(file))) return null;
  const r = await Backup.restore(file);
  log(`Database restored from ${file} by ${u.username}`);
  current = null;
  return r;
}

def('backup:restore', OWNER, (p, u) => {
  const name = path.basename(String(p && p.name));
  if (!/^(pos|pre-restore)-.*\.db$/.test(name)) throw new AppError('Invalid backup file.');
  return doRestore(path.join(Backup.backupDir(), name), u);
});
def('backup:restoreFile', OWNER, async (p, u) => {
  const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose a backup file', properties: ['openFile'], filters: [{ name: 'POS backup', extensions: ['db'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return doRestore(r.filePaths[0], u);
});

// ---------- misc ----------
def('printers:list', OWNER, () => Printing.listPrinters(mainWindow));
def('app:info', OWNER, () => ({ version: app.getVersion(), dataDir: app.getPath('userData'), dbPath: db.filePath(), backupDir: Backup.backupDir() }));

function userMessage(e) {
  if (e instanceof AppError) return { message: e.message, code: e.code };
  const code = e && e.code ? String(e.code) : '';
  log(`Unhandled error: ${e && e.stack ? e.stack : e}`);
  if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') return { message: 'The database is busy. Please try again.', code: 'BUSY' };
  if (code === 'SQLITE_FULL') return { message: 'The disk is full. Free some space and try again.', code: 'DISK_FULL' };
  if (code.startsWith('SQLITE_CONSTRAINT')) return { message: 'That change conflicts with existing data.', code: 'CONSTRAINT' };
  return { message: 'Something went wrong. The problem was logged; please try again.', code: 'INTERNAL' };
}

function register({ window, appUrlPrefix, logger }) {
  mainWindow = window; log = logger || log;
  ipcMain.handle('rpc', async (event, name, payload) => {
    try {
      const frameUrl = event.senderFrame && event.senderFrame.url;
      if (!frameUrl || !frameUrl.startsWith(appUrlPrefix)) throw new AppError('Request rejected.', 'FORBIDDEN');
      const h = Object.prototype.hasOwnProperty.call(H, name) ? H[name] : null;
      if (!h) throw new AppError('Unknown request.', 'NOT_FOUND');
      if (h.access !== PUBLIC) {
        if (!current) throw new AppError('Please sign in.', 'NOT_AUTHENTICATED');
        if (h.access === OWNER && current.role !== 'owner') throw new AppError('Only the owner can do this.', 'FORBIDDEN');
      }
      const data = await h.fn(payload && typeof payload === 'object' ? payload : (payload == null ? {} : { value: payload }), current);
      return { ok: true, data: data === undefined ? null : data };
    } catch (e) {
      return { ok: false, error: userMessage(e) };
    }
  });
}

function setWindow(w) { mainWindow = w; }

module.exports = { register, setWindow, signOut: () => { current = null; } };
