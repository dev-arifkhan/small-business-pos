'use strict';
const db = require('./db');

function log(user, action, detail) {
  try {
    db.get().prepare('INSERT INTO audit_log(at,user_name,action,detail) VALUES (?,?,?,?)')
      .run(new Date().toISOString(), user ? user.username : null, action, detail ? String(detail).slice(0, 500) : null);
  } catch (_) { /* auditing must never break a workflow */ }
}

function recent(limit = 200) {
  return db.get().prepare('SELECT at, user_name, action, detail FROM audit_log ORDER BY id DESC LIMIT ?').all(limit);
}

module.exports = { log, recent };
