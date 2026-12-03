'use strict';
const db = require('./db');
const V = require('./validate');
const Money = require('../../shared/money');
const Audit = require('./audit');
const { AppError } = require('./errors');

// Editable settings: type, default and validator.
const DEFS = {
  store_name:    { def: '', v: (x) => V.str(x, 'Store name', { required: true, max: 100 }) },
  owner_name:    { def: '', v: (x) => V.str(x, 'Owner name', { required: true, max: 100 }) },
  store_address: { def: '', v: (x) => V.str(x, 'Address', { required: true, max: 300, multiline: true }) },
  phone:         { def: '', v: (x) => V.str(x, 'Phone number', { required: true, max: 30 }) },
  email: { def: '', v: (x) => {
    const s = V.str(x, 'Email', { max: 120 });
    if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new AppError('Email address is not valid.');
    return s;
  } },
  gstin: { def: '', v: (x) => {
    const s = V.str(x, 'GSTIN', { max: 15 }).toUpperCase();
    if (s && !/^[0-9A-Z]{15}$/.test(s)) throw new AppError('GSTIN must be 15 letters/digits.');
    return s;
  } },
  currency_code:   { def: 'INR', v: (x) => {
    const s = V.str(x, 'Currency code', { required: true, max: 3 }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(s)) throw new AppError('Currency code must be 3 letters (for example INR).');
    return s;
  } },
  currency_symbol: { def: '₹', v: (x) => V.str(x, 'Currency symbol', { required: true, max: 4 }) },
  invoice_prefix:  { def: 'INV', v: (x) => {
    const s = V.str(x, 'Invoice prefix', { max: 10 });
    if (!/^[A-Za-z0-9-]*$/.test(s)) throw new AppError('Invoice prefix may only contain letters, digits and dashes.');
    return s;
  } },
  invoice_footer:  { def: 'Thank you for visiting!', v: (x) => V.str(x, 'Invoice footer', { max: 200, multiline: true }) },
  receipt_header_note: { def: '', v: (x) => V.str(x, 'Header note', { max: 100 }) },
  tax_enabled:   { def: false, bool: true },
  tax_name:      { def: 'GST', v: (x) => V.str(x, 'Tax name', { required: true, max: 20 }) },
  tax_rate_bp:   { def: 0, int: true },
  tax_inclusive: { def: true, bool: true },
  allow_negative_stock:    { def: false, bool: true },
  allow_discount_stacking: { def: false, bool: true },
  offers_enabled:          { def: true, bool: true },
  cashier_max_discount_pct: { def: 10, int: true, v: (x) => V.int(x, 'Cashier discount limit', { min: 0, max: 100 }) },
  receipt_width: { def: '80', v: (x) => V.oneOf(x, 'Receipt width', ['58', '80', 'a4']) },
  receipt_font:  { def: 'medium', v: (x) => V.oneOf(x, 'Receipt font size', ['small', 'medium', 'large']) },
  receipt_show_code: { def: true, bool: true },
  receipt_show_logo: { def: true, bool: true },
  print_silent: { def: false, bool: true },
  printer_name: { def: '', v: (x) => V.str(x, 'Printer', { max: 200 }) },
  auto_print:   { def: false, bool: true },
  auto_backup_enabled: { def: true, bool: true },
  backup_retention: { def: 14, int: true, v: (x) => V.int(x, 'Backups to keep', { min: 1, max: 365 }) },
  idle_logout_min:  { def: 0, int: true, v: (x) => V.int(x, 'Auto-logout minutes', { min: 0, max: 480 }) },
};

// Internal keys (never writable through settings:update).
const INTERNAL = { setup_complete: '0', invoice_next: '1', logo: '', backup_dir: '', last_auto_backup: '', last_backup_error: '', auth_api_url: '' };

const PUBLIC_KEYS = ['store_name', 'currency_code', 'currency_symbol', 'tax_enabled', 'tax_name', 'tax_rate_bp',
  'tax_inclusive', 'allow_negative_stock', 'offers_enabled', 'auto_print', 'idle_logout_min', 'receipt_width'];

function rawAll() {
  const out = {};
  for (const r of db.get().prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}

function typed(key, raw) {
  const d = DEFS[key];
  if (raw === undefined) return d.def;
  if (d.bool) return raw === '1';
  if (d.int) return parseInt(raw, 10);
  return raw;
}

function getAll() {
  const raw = rawAll();
  const out = {};
  for (const k of Object.keys(DEFS)) out[k] = typed(k, raw[k]);
  out.tax_rate_pct = Money.bpToStr(out.tax_rate_bp);
  out.has_logo = !!raw.logo;
  out.backup_dir = raw.backup_dir || '';
  out.last_auto_backup = raw.last_auto_backup || '';
  out.last_backup_error = raw.last_backup_error || '';
  out.setup_complete = raw.setup_complete === '1';
  return out;
}

function getPublic() {
  const all = getAll();
  const out = {};
  for (const k of PUBLIC_KEYS) out[k] = all[k];
  return out;
}

function getInternal(key) {
  const r = db.get().prepare('SELECT value FROM settings WHERE key=?').get(key);
  return r ? r.value : INTERNAL[key];
}

function setInternal(key, value) {
  db.get().prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
}

function getLogo() { return getInternal('logo') || ''; }

// Validates a patch and returns {key: storedString}. Only known keys are accepted.
function validatePatch(patch) {
  if (!patch || typeof patch !== 'object') throw new AppError('Nothing to save.');
  const p = { ...patch };
  if ('tax_rate_pct' in p) { p.tax_rate_bp = V.percentBp(p.tax_rate_pct, 'Tax rate', { required: false }) || 0; delete p.tax_rate_pct; }
  const out = {};
  for (const [k, v] of Object.entries(p)) {
    const d = DEFS[k];
    if (!d) continue; // ignore unknown / internal keys
    if (d.bool) out[k] = V.bool(v) ? '1' : '0';
    else if (d.int && !d.v) out[k] = String(V.int(v, k, { min: 0, max: 10000 }));
    else out[k] = String(d.v(v));
  }
  if ('tax_enabled' in out && out.tax_enabled === '1') {
    const rate = 'tax_rate_bp' in out ? Number(out.tax_rate_bp) : getAll().tax_rate_bp;
    if (rate <= 0) throw new AppError('Enter a tax rate greater than 0, or turn tax off.');
  }
  return out;
}

function update(patch, user) {
  const clean = validatePatch(patch);
  const d = db.get();
  d.transaction(() => { for (const [k, v] of Object.entries(clean)) setInternal(k, v); })();
  Audit.log(user, 'settings.update', Object.keys(clean).join(','));
  return getAll();
}

const IMG_MAGIC = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/webp', null], // checked separately (RIFF....WEBP)
];

// Accepts a Buffer, verifies it really is a small PNG/JPEG/WEBP and returns a data URL.
function logoToDataUrl(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new AppError('The selected file is empty.');
  if (buf.length > 400 * 1024) throw new AppError('Logo must be smaller than 400 KB.');
  let mime = null;
  for (const [m, magic] of IMG_MAGIC) {
    if (magic && magic.every((b, i) => buf[i] === b)) mime = m;
  }
  if (!mime && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') mime = 'image/webp';
  if (!mime) throw new AppError('Logo must be a PNG, JPEG or WEBP image.');
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function setLogo(dataUrl, user) {
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
    throw new AppError('Invalid logo image.');
  }
  setInternal('logo', dataUrl);
  Audit.log(user, 'settings.logo', 'set');
}

function clearLogo(user) { setInternal('logo', ''); Audit.log(user, 'settings.logo', 'cleared'); }

module.exports = { DEFS, getAll, getPublic, getInternal, setInternal, getLogo, update, validatePatch, logoToDataUrl, setLogo, clearLogo };
