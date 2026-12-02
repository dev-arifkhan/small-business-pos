'use strict';
Views.inventory = {
  title: 'Inventory', roles: ['owner'],
  async render(root) {
    const st = { tab: 'stock', q: '', low: false, offset: 0, hoff: 0 };
    const tabs = h('div', { class: 'tabs' }); const area = h('div');
    const setTab = (t) => { st.tab = t; draw(); };

    function drawTabs() {
      tabs.replaceChildren(...[['stock', 'Current stock'], ['history', 'Stock history']].map(([k, l]) => h('button', { class: st.tab === k ? 'on' : '', onclick: () => setTab(k) }, l)));
    }
    async function draw() { drawTabs(); area.replaceChildren(); try { await (st.tab === 'stock' ? drawStock() : drawHistory()); } catch (e) { toastError(e); } }

    async function drawStock() {
      const q = h('input', { class: 'input', placeholder: 'Search name or barcode…', value: st.q, style: { minWidth: '260px' } });
      const low = chk('low', 'Low stock only', st.low);
      const tbody = h('tbody'); const pager = h('div', { class: 'pager' });
      async function load() {
        const r = await api('products:list', { q: st.q, lowOnly: st.low, limit: 100, offset: st.offset });
        tbody.replaceChildren(...(r.rows.length ? r.rows.map((p) => {
          const lowNow = p.active && p.stock <= p.low_stock;
          return h('tr', { class: lowNow ? 'low' : '' }, h('td', null, p.name, p.code ? h('div', { class: 'muted small' }, p.code) : null),
            h('td', { class: 'num' }, String(p.stock)), h('td', { class: 'num' }, String(p.low_stock)),
            h('td', null, p.stock < 0 ? chip('Negative', 'bad') : lowNow ? chip(p.stock <= 0 ? 'Out of stock' : 'Low stock', p.stock <= 0 ? 'bad' : 'warn') : chip('OK', 'ok'), !p.active ? [' ', chip('Inactive')] : null),
            h('td', { class: 'act' }, h('button', { class: 'btn sm', onclick: () => adjust(p, load) }, 'Adjust'), ' ', h('button', { class: 'btn sm', onclick: () => showHistory(p) }, 'History')));
        }) : [emptyRow(5, st.low ? 'Nothing is running low.' : 'No products found.')]));
        const to = Math.min(st.offset + 100, r.total);
        pager.replaceChildren(h('span', null, `${r.total ? st.offset + 1 : 0}–${to} of ${r.total}`),
          h('button', { class: 'btn sm', disabled: st.offset === 0, onclick: () => { st.offset = Math.max(0, st.offset - 100); load(); } }, 'Previous'),
          h('button', { class: 'btn sm', disabled: to >= r.total, onclick: () => { st.offset += 100; load(); } }, 'Next'));
      }
      q.addEventListener('input', debounce(() => { st.q = q.value.trim(); st.offset = 0; load().catch(toastError); }, 200));
      low.querySelector('input').addEventListener('change', (e) => { st.low = e.target.checked; st.offset = 0; load().catch(toastError); });
      low.style.margin = '0';
      area.replaceChildren(h('div', { class: 'toolbar' }, q, low),
        h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Product', 'In stock', 'Alert at', 'Status', ''].map((t, i) => h('th', { class: i === 1 || i === 2 ? 'num' : '' }, t)))), tbody)), pager);
      await load();
    }

    function movementTable(rows, showProduct) {
      return h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['When', showProduct ? 'Product' : null, 'Change', 'Balance', 'Reason', 'By'].filter(Boolean).map((t, i) => h('th', { class: t === 'Change' || t === 'Balance' ? 'num' : '' }, t)))),
        h('tbody', null, rows.length ? rows.map((m) => h('tr', null, h('td', { class: 'nowrap' }, fmtDateTime(m.created_at)), showProduct ? h('td', null, m.product_name) : null,
          h('td', { class: 'num', style: { color: m.change < 0 ? 'var(--bad)' : 'var(--ok)', fontWeight: 600 } }, (m.change > 0 ? '+' : '') + m.change), h('td', { class: 'num' }, String(m.balance)),
          h('td', null, m.reason, m.ref ? h('span', { class: 'muted small' }, ` (${m.ref})`) : null), h('td', null, m.user_name || '—'))) : [emptyRow(6, 'No stock movements yet.')])));
    }

    async function drawHistory() {
      const rows = await api('inventory:history', { limit: 100, offset: st.hoff });
      area.replaceChildren(movementTable(rows, true), h('div', { class: 'pager' },
        h('button', { class: 'btn sm', disabled: st.hoff === 0, onclick: () => { st.hoff = Math.max(0, st.hoff - 100); draw(); } }, 'Newer'),
        h('button', { class: 'btn sm', disabled: rows.length < 100, onclick: () => { st.hoff += 100; draw(); } }, 'Older')));
    }

    async function showHistory(p) {
      try { const rows = await api('inventory:history', { productId: p.id, limit: 200 });
        openModal({ title: `Stock history — ${p.name}`, width: '760px', body: movementTable(rows, false), actions: [{ label: 'Close', onClick: (m) => m.close() }] }); } catch (e) { toastError(e); }
    }

    function adjust(p, reload) {
      const mode = sel('mode', [['add', 'Add stock (received)'], ['remove', 'Remove stock (damage, loss, correction)'], ['set', 'Set exact count (stock-take)']], 'add');
      const qty = inp('qty', { inputmode: 'numeric', autofocus: true, required: true });
      const reason = inp('reason', { maxlength: 200, required: true, list: 'reasons', placeholder: 'e.g. Supplier delivery, Damaged, Stock-take' });
      const preview = h('div', { class: 'muted small' });
      const upd = () => { const n = parseInt(qty.value, 10); if (!Number.isInteger(n)) { preview.textContent = `Current stock: ${p.stock}`; return; }
        const t = mode.value === 'add' ? p.stock + n : mode.value === 'remove' ? p.stock - n : n; preview.textContent = `Current stock ${p.stock} → new stock ${t}`; };
      qty.addEventListener('input', upd); mode.addEventListener('change', upd); upd();
      const form = h('form', { id: 'adj-form', novalidate: true }, field('Adjustment', mode), field('Quantity', qty, null, true), preview,
        field('Reason (required)', reason, null, true), h('datalist', { id: 'reasons' }, ['Supplier delivery', 'Damaged', 'Expired', 'Stock-take correction', 'Returned to supplier', 'Sample / own use'].map((r) => h('option', { value: r }))), h('div', { class: 'form-error' }));
      const m = openModal({ title: `Adjust stock — ${p.name}`, body: form, width: '480px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Save adjustment', kind: 'primary', submit: 'adj-form' }] });
      form.addEventListener('submit', async (e) => { e.preventDefault();
        await busy(m.el.querySelector('button[type=submit]'), async () => {
          try { await api('inventory:adjust', { productId: p.id, mode: mode.value, qty: qty.value.trim(), reason: reason.value }); m.close(); toast('Stock updated', 'ok'); reload(); } catch (ex) { m.setError(ex.message); }
        }); });
    }

    root.replaceChildren(h('div', { class: 'page-head' }, h('h1', null, 'Inventory')), tabs, area);
    draw();
  },
};
