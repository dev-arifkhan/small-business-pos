'use strict';
const Money = require('../../shared/money');
const { AppError } = require('./errors');

const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function str(v, name, { min = 0, max = 200, required = false, multiline = false } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new AppError(`${name} is invalid.`);
  v = v.trim();
  if (!multiline && /[\r\n\t]/.test(v)) throw new AppError(`${name} must be a single line.`);
  if (CTRL.test(v)) throw new AppError(`${name} contains invalid characters.`);
  if (required && !v) throw new AppError(`${name} is required.`);
  if (v && v.length < min) throw new AppError(`${name} must be at least ${min} characters.`);
  if (v.length > max) throw new AppError(`${name} must be at most ${max} characters.`);
  return v;
}

function int(v, name, { min = -2147483648, max = 2147483647, required = true } = {}) {
  if (v === '' || v == null) {
    if (required) throw new AppError(`${name} is required.`);
    return null;
  }
  const n = typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isInteger(n)) throw new AppError(`${name} must be a whole number.`);
  if (n < min || n > max) throw new AppError(`${name} must be between ${min} and ${max}.`);
  return n;
}

function bool(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

function oneOf(v, name, list) {
  if (!list.includes(v)) throw new AppError(`${name} is invalid.`);
  return v;
}

function money(v, name, { required = true } = {}) {
  if (v === '' || v == null) {
    if (required) throw new AppError(`${name} is required.`);
    return null;
  }
  const m = Money.parse(v);
  if (m == null) throw new AppError(`${name} must be a valid amount (for example 49.50).`);
  return m;
}

function percentBp(v, name, { required = true } = {}) {
  if (v === '' || v == null) {
    if (required) throw new AppError(`${name} is required.`);
    return null;
  }
  const bp = Money.parsePercent(v);
  if (bp == null) throw new AppError(`${name} must be a percentage between 0 and 100.`);
  return bp;
}

function dateStr(v, name, { required = false } = {}) {
  if (v === '' || v == null) {
    if (required) throw new AppError(`${name} is required.`);
    return null;
  }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(`${name} must be a date.`);
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) throw new AppError(`${name} is not a valid date.`);
  return v;
}

// Local-time helpers. Timestamps are stored as UTC ISO strings; "days" are local days.
const pad = (n) => String(n).padStart(2, '0');
function localDate(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function dayStartISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toISOString(); }
function dayEndISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d + 1).toISOString(); }
function likeEscape(s) { return s.replace(/[\\%_]/g, (c) => '\\' + c); }

module.exports = { str, int, bool, oneOf, money, percentBp, dateStr, localDate, dayStartISO, dayEndISO, likeEscape };
