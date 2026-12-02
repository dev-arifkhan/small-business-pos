'use strict';
// Small DOM + UI toolkit. User data is only ever inserted as text nodes (never as HTML).

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let pendingValue;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') pendingValue = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (kid) => {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(add); return; }
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  };
  kids.forEach(add);
  if (pendingValue !== undefined) el.value = pendingValue;
  return el;
}

async function api(name, payload) {
  let r;
  try { r = await window.pos.call(name, payload); } catch (e) { throw new Error('Could not reach the application. Please restart it.'); }
  if (!r || !r.ok) {
    const err = new Error(r && r.error ? r.error.message : 'Unknown error');
    err.code = r && r.error ? r.error.code : 'ERROR';
    if (err.code === 'NOT_AUTHENTICATED' && window.App) window.App.onSessionLost();
    throw err;
  }
  return r.data;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (iso) => { const d = new Date(iso); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fmtDateTime = (iso) => { const d = new Date(iso); return `${fmtDate(iso)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const money = (p) => Money.fmt(p, window.App ? window.App.cur : undefined);

// ---------- form helpers ----------
function field(label, input, hint, required) {
  return h('label', { class: 'field' }, h('span', { class: required ? 'req' : '' }, label), input, hint ? h('small', null, hint) : null);
}
function inp(name, o = {}) {
  return h('input', { class: 'input', name, type: o.type || 'text', value: o.value == null ? '' : o.value, placeholder: o.placeholder,
    maxlength: o.maxlength, inputmode: o.inputmode, autocomplete: 'off', required: o.required, min: o.min, max: o.max, step: o.step,
    list: o.list, id: o.id, autofocus: o.autofocus, disabled: o.disabled, minlength: o.minlength, spellcheck: 'false' });
}
function sel(name, options, value, extra = {}) {
  return h('select', { class: 'input', name: name || null, ...extra }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
}
function chk(name, label, checked) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!checked }), h('span', null, label));
}
function collect(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach((el) => {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; } else out[el.name] = el.value;
  });
  return out;
}

// ---------- modal / toast ----------
const modalStack = [];
function openModal({ title, body, actions = [], width = '520px', closable = true, onClose }) {
  const overlay = h('div', { class: 'overlay' });
  const m = { el: overlay, closed: false };
  m.close = () => {
    if (m.closed) return; m.closed = true; overlay.remove();
    modalStack.splice(modalStack.indexOf(m), 1);
    if (m.prevFocus && document.contains(m.prevFocus)) m.prevFocus.focus();
    if (onClose) onClose();
  };
  m.closable = closable;
  m.setError = (msg) => { const e = overlay.querySelector('.form-error'); if (e) e.textContent = msg || ''; };
  const foot = actions.length ? h('div', { class: 'modal-foot' }, actions.map((a) => h('button', {
    class: 'btn ' + (a.kind || ''), type: a.submit ? 'submit' : 'button', form: a.submit, id: a.id,
    onclick: a.submit ? null : (e) => a.onClick(m, e.currentTarget),
  }, a.label))) : null;
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', style: { maxWidth: width } },
    h('div', { class: 'modal-head' }, h('h3', null, title), closable ? h('button', { class: 'icon-btn', 'aria-label': 'Close', type: 'button', onclick: m.close }, '✕') : null),
    h('div', { class: 'modal-body' }, body), foot);
  overlay.append(box);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay && closable) m.close(); });
  m.prevFocus = document.activeElement;
  document.getElementById('modals').append(overlay);
  modalStack.push(m);
  const f = overlay.querySelector('[autofocus]') || overlay.querySelector('input:not([type=checkbox]), select, textarea');
  if (f) setTimeout(() => f.focus(), 0);
  return m;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) {
    const top = modalStack[modalStack.length - 1];
    if (top.closable) { e.preventDefault(); e.stopPropagation(); top.close(); }
  }
}, true);

// Runs fn while the button is disabled (prevents double submission).
async function busy(btn, fn) {
  if (btn) { if (btn.dataset.busy) return; btn.dataset.busy = '1'; btn.disabled = true; }
  try { return await fn(); } finally { if (btn) { delete btn.dataset.busy; btn.disabled = false; } }
}

function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind, role: 'status' }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 7000 : 3500);
}
const toastError = (e) => toast(e && e.message ? e.message : String(e), 'error');

function confirmBox({ title = 'Please confirm', message, confirmLabel = 'Confirm', danger = false, detail }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    openModal({
      title, width: '440px', onClose: () => finish(false),
      body: [h('p', { style: { margin: 0 } }, message), detail ? h('p', { class: 'muted small' }, detail) : null],
      actions: [
        { label: 'Cancel', onClick: (m) => m.close() },
        { label: confirmLabel, kind: danger ? 'danger solid' : 'primary', id: 'confirm-ok', onClick: (m) => { finish(true); m.close(); } },
      ],
    });
    setTimeout(() => { const b = document.getElementById('confirm-ok'); if (b) b.focus(); }, 10);
  });
}

// Searchable product picker used by the offer form.
function productPicker(initial, onChange) {
  let selected = initial || null;
  const input = h('input', { class: 'input', placeholder: 'Type a product name or code…', autocomplete: 'off', spellcheck: 'false' });
  const chipBox = h('div', { class: 'small', style: { marginTop: '4px' } });
  const drop = h('div', { class: 'drop hidden' });
  const showSel = () => { chipBox.textContent = selected ? `Selected: ${selected.name}` : 'No product selected'; };
  const search = debounce(async () => {
    const q = input.value.trim(); if (!q) { drop.classList.add('hidden'); return; }
    try {
      const r = await api('products:list', { q, limit: 8 });
      drop.replaceChildren(...(r.rows.length ? r.rows.map((p) => h('button', { type: 'button', onclick: () => {
        selected = { id: p.id, name: p.name }; input.value = ''; drop.classList.add('hidden'); showSel(); if (onChange) onChange(selected);
      } }, `${p.name}${p.code ? '  ·  ' + p.code : ''}`)) : [h('div', { class: 'empty small' }, 'No match')]));
      drop.classList.remove('hidden');
    } catch (e) { toastError(e); }
  }, 150);
  input.addEventListener('input', search);
  showSel();
  return { el: h('div', { class: 'picker' }, input, drop, chipBox), getId: () => (selected ? selected.id : null) };
}

function chip(text, kind) { return h('span', { class: 'chip ' + (kind || '') }, text); }
function emptyRow(cols, text) { return h('tr', null, h('td', { colspan: cols, class: 'empty' }, text)); }

window.Views = {};
