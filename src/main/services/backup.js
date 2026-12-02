'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const db = require('./db');
const Settings = require('./settings');
const Audit = require('./audit');
const { AppError } = require('./errors');

let defaultDir = null;
function init({ defaultDir: dir }) { defaultDir = dir; }

function backupDir() {
  const custom = Settings.getInternal('backup_dir');
  return custom || defaultDir;
}

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Opens a backup read-only and checks it is a healthy database of this application.
function verify(file) {
  let t;
  try {
    t = new Database(file, { readonly: true, fileMustExist: true });
    const ok = t.pragma('integrity_check', { simple: true });
    if (ok !== 'ok') throw new AppError('The backup file is damaged (integrity check failed).');
    const tables = new Set(t.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    for (const need of ['users', 'products', 'sales', 'sale_items', 'settings']) {
      if (!tables.has(need)) throw new AppError('This file is not a backup of this application.');
    }
    const ver = t.pragma('user_version', { simple: true });
    if (ver > db.SCHEMA_VERSION) throw new AppError('This backup was made by a newer version of the application.');
    return { version: ver };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('The selected file is not a valid backup database.');
  } finally { if (t) t.close(); }
}

// Never overwrites: the name includes a timestamp and a counter is added on collision.
async function create({ dir, kind = 'manual' } = {}) {
  const target = dir || backupDir();
  try { fs.mkdirSync(target, { recursive: true }); } catch (e) { throw new AppError(`Cannot use backup folder: ${e.message}`); }
  let name = `pos-${kind}-${stamp()}.db`; let n = 1;
  while (fs.existsSync(path.join(target, name))) name = `pos-${kind}-${stamp()}-${++n}.db`;
  const dest = path.join(target, name);
  try {
    await db.get().backup(dest);       // SQLite online-backup API: consistent even while the app is in use
    verify(dest);
  } catch (e) {
    try { fs.unlinkSync(dest); } catch (_) { /* ignore */ }
    throw e instanceof AppError ? e : new AppError(`Backup failed: ${e.message}`);
  }
  return { path: dest, name, size: fs.statSync(dest).size };
}

function list() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return { dir, files: [] };
  const files = fs.readdirSync(dir).filter((f) => /^(pos|pre-restore)-.*\.db$/.test(f)).map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return { name: f, size: st.size, mtime: st.mtime.toISOString() };
  }).sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return { dir, files };
}

// Only automatic backups are pruned; manual and pre-restore backups are never deleted by the app.
function pruneAuto(keep) {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return;
  const autos = fs.readdirSync(dir).filter((f) => /^pos-auto-.*\.db$/.test(f)).sort().reverse();
  for (const f of autos.slice(keep)) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) { /* ignore */ } }
}

async function runAutoIfDue(log = () => {}) {
  const S = Settings.getAll();
  if (!S.auto_backup_enabled) return null;
  const last = S.last_auto_backup ? Date.parse(S.last_auto_backup) : 0;
  if (Date.now() - last < 20 * 3600 * 1000) return null;
  try {
    const r = await create({ kind: 'auto' });
    Settings.setInternal('last_auto_backup', new Date().toISOString());
    Settings.setInternal('last_backup_error', '');
    pruneAuto(S.backup_retention);
    Audit.log(null, 'backup.auto', r.name);
    return r;
  } catch (e) {
    log('Automatic backup failed: ' + e.message);
    Settings.setInternal('last_backup_error', `${new Date().toISOString()} — ${e.message}`);
    return null;
  }
}

// Replaces the live database with a verified backup. A safety copy of the current data is taken first.
async function restore(file) {
  if (typeof file !== 'string' || !fs.existsSync(file)) throw new AppError('Backup file not found.');
  verify(file);
  const current = db.filePath();
  if (path.resolve(file) === path.resolve(current)) throw new AppError('Choose a backup file, not the live database.');
  const safety = await create({ kind: 'pre-restore' });
  db.close();
  const tmp = current + '.restoring';
  try {
    fs.copyFileSync(file, tmp);
    for (const ext of ['-wal', '-shm']) { try { fs.unlinkSync(current + ext); } catch (_) { /* none */ } }
    fs.renameSync(tmp, current);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    db.open(current);                  // put the original back in service
    throw new AppError(`Restore failed, your current data is unchanged: ${e.message}`);
  }
  try { db.open(current); } catch (e) {
    throw new AppError(`The restored database could not be opened: ${e.message}. A safety copy of your previous data is at ${safety.path}`);
  }
  Audit.log(null, 'backup.restore', path.basename(file));
  return { safetyBackup: safety.name };
}

module.exports = { init, backupDir, create, list, verify, restore, runAutoIfDue, pruneAuto };
