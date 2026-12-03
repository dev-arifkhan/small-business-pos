'use strict';
const db = require('./db');
const V = require('./validate');
const Settings = require('./settings');

function dashboard() {
  const d = db.get();
  const today = V.localDate();
  const a = V.dayStartISO(today), b = V.dayEndISO(today);
  const t = d.prepare("SELECT COALESCE(SUM(total),0) AS total, COUNT(*) AS count FROM sales WHERE status='completed' AND created_at>=? AND created_at<?").get(a, b);
  const profit = d.prepare(`SELECT COALESCE(SUM(CASE WHEN si.cost IS NOT NULL THEN (si.unit_price - si.cost) * si.qty ELSE 0 END),0) AS total,
    SUM(CASE WHEN si.cost IS NULL THEN 1 ELSE 0 END) AS uncosted_lines
    FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.status='completed' AND s.created_at>=? AND s.created_at<?`).get(a, b);
  const prod = d.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(active),0) AS active FROM products').get();
  const low = d.prepare('SELECT id,name,code,stock,low_stock FROM products WHERE active=1 AND stock <= low_stock ORDER BY stock, name COLLATE NOCASE LIMIT 10').all();
  const lowCount = d.prepare('SELECT COUNT(*) AS c FROM products WHERE active=1 AND stock <= low_stock').get().c;
  const recent = d.prepare('SELECT id,invoice_no,created_at,cashier_name,total,payment_method,status FROM sales ORDER BY id DESC LIMIT 8').all();
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const top = d.prepare(`SELECT si.name, SUM(si.qty) AS qty, SUM(si.net) AS revenue FROM sale_items si
    JOIN sales s ON s.id=si.sale_id WHERE s.status='completed' AND s.created_at >= ?
    GROUP BY si.name ORDER BY qty DESC, revenue DESC LIMIT 5`).all(since);
  const S = Settings.getAll();
  return {
    today: { total: t.total, count: t.count, profit: profit.total, uncostedLines: profit.uncosted_lines || 0 },
    products: { total: prod.total, active: prod.active },
    lowStock: { count: lowCount, items: low },
    recent, top,
    backup: { enabled: S.auto_backup_enabled, last: S.last_auto_backup, error: S.last_backup_error },
  };
}

module.exports = { dashboard };
