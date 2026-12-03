'use strict';
const crypto = require('crypto');
const db = require('./db');
const V = require('./validate');
const Audit = require('./audit');
const Settings = require('./settings');
const { hashPassword, verifyPassword, DUMMY_HASH } = require('./security');
const { AppError } = require('./errors');

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;
const RECOVERY_MAX_ATTEMPTS = 5;
const RECOVERY_LOCK_MS = 15 * 60 * 1000;
const DUMMY_RECOVERY_HASH = crypto.createHash('sha256').update('not-a-real-recovery-code').digest();

function normalizeRecoveryCode(code) {
  return typeof code === 'string' ? code.replace(/[\s-]/g, '').toUpperCase() : '';
}
function recoveryHash(code) {
  return crypto.createHash('sha256').update(normalizeRecoveryCode(code), 'utf8').digest('hex');
}
function makeRecoveryCode() {
  const raw = crypto.randomBytes(20).toString('hex').toUpperCase();
  return raw.match(/.{1,8}/g).join('-');
}
function recoveryMatches(code, storedHash) {
  const candidate = Buffer.from(recoveryHash(code), 'hex');
  const expected = /^[a-f0-9]{64}$/i.test(String(storedHash || '')) ? Buffer.from(storedHash, 'hex') : DUMMY_RECOVERY_HASH;
  return crypto.timingSafeEqual(candidate, expected);
}
function genericRecoveryError() {
  return new AppError('Unable to recover the account. Check the details and try again.', 'RECOVERY_FAILED');
}

const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email || '', mobile: u.mobile || '', display_name: u.display_name, role: u.role });

function checkPassword(pw, name = 'Password') {
  if (typeof pw !== 'string') throw new AppError(`${name} is required.`);
  if (pw.length < 8) throw new AppError(`${name} must be at least 8 characters.`);
  if (pw.length > 128) throw new AppError(`${name} is too long.`);
  return pw;
}

function checkUsername(u) {
  const value = V.str(u, 'Username', { required: true, min: 3, max: 254 });
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return value.toLowerCase();
  if (value.length > 30 || !/^[A-Za-z0-9._-]+$/.test(value)) throw new AppError('Enter a valid email address or a username using letters, digits, dot, dash and underscore.');
  return value;
}

function needsSetup() {
  return db.get().prepare('SELECT COUNT(*) c FROM users').get().c === 0;
}

// One-time first-run setup: store details + the owner account, saved atomically.
function completeSetup(data) {
  if (!needsSetup()) throw new AppError('Setup has already been completed.', 'FORBIDDEN');
  const d = data || {};
  const email = d.owner_email ? V.str(d.owner_email, 'Email address', { required: true, max: 254 }).toLowerCase() : '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Enter a valid email address.');
  const mobile = d.owner_mobile ? V.str(d.owner_mobile, 'Mobile number', { required: true, min: 7, max: 20 }) : '';
  const username = checkUsername(email || d.username);
  const display = V.str(d.owner_name, 'Owner name', { required: true, max: 100 });
  const password = checkPassword(d.password);
  if (d.password !== d.password2) throw new AppError('Passwords do not match.');
  const patch = {};
  const keys = ['store_name', 'owner_name', 'store_address', 'phone', 'email', 'gstin', 'currency_code', 'currency_symbol',
    'invoice_prefix', 'invoice_footer', 'tax_enabled', 'tax_name', 'tax_rate_pct', 'tax_inclusive'];
  for (const k of keys) if (k in d) patch[k] = d[k];
  const clean = Settings.validatePatch(patch);
  const logo = d.logo ? String(d.logo) : '';
  const hash = hashPassword(password);
  const database = db.get();
  let recoveryCode = '';
  database.transaction(() => {
    for (const [k, v] of Object.entries(clean)) Settings.setInternal(k, v);
    if (logo) Settings.setLogo(logo, null);
    const info = database.prepare('INSERT INTO users(username,display_name,password_hash,role,created_at,email,mobile) VALUES (?,?,?,?,?,?,?)')
      .run(username, display, hash, 'owner', new Date().toISOString(), email || null, mobile || null);
    recoveryCode = makeRecoveryCode();
    database.prepare('INSERT INTO recovery_credentials(user_id,code_hash,created_at) VALUES (?,?,?)')
      .run(Number(info.lastInsertRowid), recoveryHash(recoveryCode), new Date().toISOString());
    Settings.setInternal('setup_complete', '1');
  })();
  Audit.log({ username }, 'setup.complete', 'Store set up');
  return { ...login(username, password), recoveryCode };
}

function rotateRecoveryCode(userId, currentPassword) {
  const d = db.get();
  const u = d.prepare("SELECT * FROM users WHERE id=? AND role='owner' AND active=1").get(userId);
  if (!u || !verifyPassword(String(currentPassword || ''), u.password_hash)) throw new AppError('Current password is incorrect.');
  const code = makeRecoveryCode();
  d.prepare(`INSERT INTO recovery_credentials(user_id,code_hash,failed_attempts,locked_until,created_at)
    VALUES (?,?,0,0,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,failed_attempts=0,locked_until=0,created_at=excluded.created_at`)
    .run(u.id, recoveryHash(code), new Date().toISOString());
  Audit.log(u, 'auth.recovery_code_rotated', null);
  return { recoveryCode: code };
}

function recoverPassword(username, code, nextPassword) {
  checkPassword(nextPassword, 'New password');
  const d = db.get();
  const name = typeof username === 'string' ? username.trim() : '';
  const u = name ? d.prepare("SELECT * FROM users WHERE username=? AND role='owner' AND active=1").get(name) : null;
  const credential = u ? d.prepare('SELECT * FROM recovery_credentials WHERE user_id=?').get(u.id) : null;
  const locked = credential && credential.locked_until > Date.now();
  const matched = recoveryMatches(code, credential && credential.code_hash);
  if (!u || !credential || locked || !matched) {
    // Keep the comparison path consistent for unknown usernames and persist per-account throttling.
    if (u && credential && !locked) {
      const attempts = credential.failed_attempts + 1;
      const until = attempts >= RECOVERY_MAX_ATTEMPTS ? Date.now() + RECOVERY_LOCK_MS : 0;
      d.prepare('UPDATE recovery_credentials SET failed_attempts=?,locked_until=? WHERE user_id=?')
        .run(attempts >= RECOVERY_MAX_ATTEMPTS ? 0 : attempts, until, u.id);
      if (until) Audit.log(u, 'auth.recovery_locked', 'Too many failed recovery attempts');
    }
    throw genericRecoveryError();
  }
  // Re-check inside a write transaction so concurrent requests cannot consume the same code twice.
  const replacement = makeRecoveryCode();
  const tx = d.transaction(() => {
    const latest = d.prepare('SELECT * FROM recovery_credentials WHERE user_id=?').get(u.id);
    const currentUser = d.prepare("SELECT * FROM users WHERE id=? AND role='owner' AND active=1").get(u.id);
    if (!latest || !currentUser || latest.locked_until > Date.now() || !recoveryMatches(code, latest.code_hash)) return false;
    d.prepare('UPDATE users SET password_hash=?,failed_attempts=0,locked_until=0 WHERE id=?')
      .run(hashPassword(nextPassword), u.id);
    d.prepare('UPDATE recovery_credentials SET code_hash=?,failed_attempts=0,locked_until=0,created_at=? WHERE user_id=?')
      .run(recoveryHash(replacement), new Date().toISOString(), u.id);
    return true;
  });
  if (!tx()) throw genericRecoveryError();
  Audit.log(u, 'auth.password_recovered', null);
  return { recoveryCode: replacement };
}

function linkEmail(username, password, email, mobile) {
  const d = db.get();
  const u = d.prepare("SELECT * FROM users WHERE username=? AND role='owner' AND active=1").get(String(username || '').trim());
  if (!u || !verifyPassword(String(password || ''), u.password_hash)) throw new AppError('Current username or password is incorrect.');
  const address = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) throw new AppError('Enter a valid email address.');
  const phone = V.str(mobile, 'Mobile number', { required: true, min: 7, max: 20 });
  if (d.prepare('SELECT 1 FROM users WHERE email=? COLLATE NOCASE AND id<>?').get(address, u.id)) throw new AppError('That email address is already linked to another account.');
  if (d.prepare('SELECT 1 FROM users WHERE username=? COLLATE NOCASE AND id<>?').get(address, u.id)) throw new AppError('That email address is already used as a username.');
  d.prepare('UPDATE users SET username=?,email=?,mobile=?,failed_attempts=0,locked_until=0 WHERE id=?').run(address, address, phone, u.id);
  Audit.log({ ...u, username: address }, 'auth.email_linked', null);
  return { email: address };
}

function recoverPasswordByEmail(email, nextPassword) {
  checkPassword(nextPassword, 'New password');
  const address = String(email || '').trim().toLowerCase();
  const d = db.get();
  const u = d.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE AND role='owner' AND active=1").get(address);
  if (!u) throw genericRecoveryError();
  d.prepare('UPDATE users SET password_hash=?,failed_attempts=0,locked_until=0 WHERE id=?').run(hashPassword(nextPassword), u.id);
  Audit.log(u, 'auth.password_recovered_email', null);
  return true;
}

function registerCashier(data) {
  const d = data || {};
  const email = V.str(d.email, 'Email address', { required: true, max: 254 }).toLowerCase();
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) throw new AppError('Enter a valid email address.');
  const display = V.str(d.display_name, 'Full name', { required: true, max: 100 });
  const password = checkPassword(d.password);
  if (db.get().prepare('SELECT 1 FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE').get(email, email)) throw new AppError('An account already exists for this email address.');
  const id = db.get().prepare("INSERT INTO users(username,email,display_name,password_hash,role,active,created_at) VALUES (?,?,?,?, 'cashier',1,?)")
    .run(email, email, display, hashPassword(password), new Date().toISOString()).lastInsertRowid;
  Audit.log({ username: email }, 'auth.cashier_registered', 'Cashier self-registration');
  return publicUser(db.get().prepare('SELECT * FROM users WHERE id=?').get(Number(id)));
}

function login(username, password) {
  const fail = () => new AppError('Invalid username or password.', 'LOGIN_FAILED');
  if (typeof username !== 'string' || typeof password !== 'string' || !username || password.length > 128) throw fail();
  const d = db.get();
  const u = d.prepare('SELECT * FROM users WHERE username = ?').get(username.trim());
  if (!u) { verifyPassword(password, DUMMY_HASH); throw fail(); }
  if (u.locked_until > Date.now()) {
    const mins = Math.ceil((u.locked_until - Date.now()) / 60000);
    throw new AppError(`Too many failed attempts. Try again in ${mins} minute(s).`, 'LOCKED');
  }
  const ok = verifyPassword(password, u.password_hash);
  if (!ok || !u.active) {
    if (!ok) {
      const attempts = u.failed_attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        d.prepare('UPDATE users SET failed_attempts=0, locked_until=? WHERE id=?').run(Date.now() + LOCK_MS, u.id);
        Audit.log(u, 'auth.locked', 'Too many failed attempts');
      } else {
        d.prepare('UPDATE users SET failed_attempts=? WHERE id=?').run(attempts, u.id);
      }
    }
    throw fail();
  }
  d.prepare('UPDATE users SET failed_attempts=0, locked_until=0 WHERE id=?').run(u.id);
  Audit.log(u, 'auth.login', null);
  return publicUser(u);
}

function changePassword(userId, current, next) {
  const d = db.get();
  const u = d.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if (!u || !verifyPassword(String(current || ''), u.password_hash)) throw new AppError('Current password is incorrect.');
  checkPassword(next, 'New password');
  d.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(next), userId);
  Audit.log(u, 'auth.password_changed', null);
  return true;
}

// ---- user management (owner only; enforced in the IPC layer) ----
function listUsers() {
  return db.get().prepare('SELECT id, username, display_name, role, active, created_at FROM users ORDER BY username COLLATE NOCASE').all();
}

function activeOwnerCount(excludeId = 0) {
  return db.get().prepare("SELECT COUNT(*) c FROM users WHERE role='owner' AND active=1 AND id != ?").get(excludeId).c;
}

function saveUser(data, actor) {
  const d = db.get();
  const display = V.str(data.display_name, 'Display name', { required: true, max: 60 });
  const role = V.oneOf(data.role, 'Role', ['owner', 'cashier']);
  const active = V.bool(data.active) ? 1 : 0;
  if (data.id) {
    const id = V.int(data.id, 'User');
    const u = d.prepare('SELECT * FROM users WHERE id=?').get(id);
    if (!u) throw new AppError('User not found.');
    if (u.role === 'owner' && (role !== 'owner' || !active) && activeOwnerCount(id) === 0) {
      throw new AppError('There must be at least one active owner account.');
    }
    if (actor && actor.id === id && !active) throw new AppError('You cannot deactivate your own account.');
    d.prepare('UPDATE users SET display_name=?, role=?, active=? WHERE id=?').run(display, role, active, id);
    Audit.log(actor, 'user.update', `${u.username} role=${role} active=${active}`);
    return id;
  }
  const username = checkUsername(data.username);
  const password = checkPassword(data.password);
  if (d.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new AppError('That username is already taken.');
  const info = d.prepare('INSERT INTO users(username,display_name,password_hash,role,active,created_at) VALUES (?,?,?,?,?,?)')
    .run(username, display, hashPassword(password), role, active, new Date().toISOString());
  Audit.log(actor, 'user.create', `${username} (${role})`);
  return Number(info.lastInsertRowid);
}

function resetPassword(id, newPassword, actor) {
  const d = db.get();
  const u = d.prepare('SELECT * FROM users WHERE id=?').get(V.int(id, 'User'));
  if (!u) throw new AppError('User not found.');
  checkPassword(newPassword, 'New password');
  d.prepare('UPDATE users SET password_hash=?, failed_attempts=0, locked_until=0 WHERE id=?').run(hashPassword(newPassword), u.id);
  Audit.log(actor, 'user.reset_password', u.username);
}

module.exports = { needsSetup, completeSetup, registerCashier, login, linkEmail, recoverPasswordByEmail, changePassword, recoverPassword, rotateRecoveryCode, listUsers, saveUser, resetPassword };
