'use strict';
const db = require('./db');
const V = require('./validate');
const Audit = require('./audit');
const Settings = require('./settings');
const { hashPassword, verifyPassword, DUMMY_HASH } = require('./security');
const { AppError } = require('./errors');

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;

const publicUser = (u) => ({ id: u.id, username: u.username, display_name: u.display_name, role: u.role });

function checkPassword(pw, name = 'Password') {
  if (typeof pw !== 'string') throw new AppError(`${name} is required.`);
  if (pw.length < 8) throw new AppError(`${name} must be at least 8 characters.`);
  if (pw.length > 128) throw new AppError(`${name} is too long.`);
  return pw;
}

function checkUsername(u) {
  const s = V.str(u, 'Username', { required: true, min: 3, max: 30 });
  if (!/^[A-Za-z0-9._-]+$/.test(s)) throw new AppError('Username may only contain letters, digits, dot, dash and underscore.');
  return s;
}

function needsSetup() {
  return db.get().prepare('SELECT COUNT(*) c FROM users').get().c === 0;
}

// One-time first-run setup: store details + the owner account, saved atomically.
function completeSetup(data) {
  if (!needsSetup()) throw new AppError('Setup has already been completed.', 'FORBIDDEN');
  const d = data || {};
  const username = checkUsername(d.username);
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
  database.transaction(() => {
    for (const [k, v] of Object.entries(clean)) Settings.setInternal(k, v);
    if (logo) Settings.setLogo(logo, null);
    database.prepare('INSERT INTO users(username,display_name,password_hash,role,created_at) VALUES (?,?,?,?,?)')
      .run(username, display, hash, 'owner', new Date().toISOString());
    Settings.setInternal('setup_complete', '1');
  })();
  Audit.log({ username }, 'setup.complete', 'Store set up');
  return login(username, password);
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

module.exports = { needsSetup, completeSetup, login, changePassword, listUsers, saveUser, resetPassword };
