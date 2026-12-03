'use strict';
Views.products = {
  title: 'Products', roles: ['owner'],
  async render(root) {
    const st = { q: '', category: '', status: 'all', offset: 0, limit: 100 };
    const tbody = h('tbody'); const pager = h('div', { class: 'pager' });
    const q = h('input', { class: 'input', placeholder: 'Search name or barcode…', style: { minWidth: '260px' }, 'aria-label': 'Search products' });
    const cat = h('select', { class: 'input', 'aria-label': 'Category filter' });
    const stat = sel('', [['all', 'All statuses'], ['active', 'Active'], ['inactive', 'Inactive']], 'all');

    async function loadCats() {
      const cats = await api('products:categories');
      cat.replaceChildren(h('option', { value: '' }, 'All categories'), ...cats.map((c) => h('option', { value: c, selected: c === st.category }, c)));
      return cats;
    }
    async function load() {
      try {
        const r = await api('products:list', { q: st.q, category: st.category, status: st.status, limit: st.limit, offset: st.offset });
        tbody.replaceChildren(...(r.rows.length ? r.rows.map((p) => h('tr', { class: p.stock <= p.low_stock && p.active ? 'low' : '' },
          h('td', { class: 'mono' }, p.code || h('span', { class: 'muted' }, '—')), h('td', null, p.name), h('td', null, p.category || h('span', { class: 'muted' }, '—')),
          h('td', { class: 'num' }, money(p.price)), h('td', { class: 'num' }, p.buying_price == null ? '—' : money(p.buying_price)),
          h('td', { class: 'num' }, `${p.stock}`, p.active && p.stock <= p.low_stock ? [' ', chip(p.stock <= 0 ? 'Out' : 'Low', p.stock <= 0 ? 'bad' : 'warn')] : null),
          h('td', null, chip(p.active ? 'Active' : 'Inactive', p.active ? 'ok' : '')),
          h('td', { class: 'act' }, h('button', { class: 'btn sm', onclick: () => edit(p) }, 'Edit'), ' ', h('button', { class: 'btn sm danger', onclick: () => remove(p) }, 'Delete'))))
          : [emptyRow(8, st.q || st.category || st.status !== 'all' ? 'No products match your filters.' : 'No products yet. Click “Add product” to create your first one.')]));
        const from = r.total ? st.offset + 1 : 0; const to = Math.min(st.offset + st.limit, r.total);
        pager.replaceChildren(h('span', null, `${from}–${to} of ${r.total}`),
          h('button', { class: 'btn sm', disabled: st.offset === 0, onclick: () => { st.offset = Math.max(0, st.offset - st.limit); load(); } }, 'Previous'),
          h('button', { class: 'btn sm', disabled: to >= r.total, onclick: () => { st.offset += st.limit; load(); } }, 'Next'));
      } catch (e) { toastError(e); }
    }

    async function edit(p) {
      const cats = await api('products:categories').catch(() => []);
      const isNew = !p;
      p = p || { name: '', code: '', category: '', price: null, buying_price: null, stock: 0, low_stock: 5, active: 1 };
      const dl = h('datalist', { id: 'cat-list' }, cats.map((c) => h('option', { value: c })));
      const form = h('form', { id: 'product-form', novalidate: true },
        field('Product name', inp('name', { value: p.name, required: true, maxlength: 120, autofocus: true }), null, true),
        h('div', { class: 'cols c2' }, field('Product code / barcode', inp('code', { value: p.code || '', maxlength: 64, placeholder: 'Type or paste the number' }), 'Must be unique, no spaces'),
          field('Category', inp('category', { value: p.category, maxlength: 60, list: 'cat-list' })), dl),
        h('div', { class: 'cols c2' }, field(`Selling price (${App.cur.symbol})`, inp('price', { value: p.price == null ? '' : Money.toInput(p.price), inputmode: 'decimal', required: true }), null, true),
          field(`Buying price (${App.cur.symbol}, optional)`, inp('buying_price', { value: p.buying_price == null ? '' : Money.toInput(p.buying_price), inputmode: 'decimal' }))),
        h('div', { class: 'cols c2' }, field('Stock quantity', inp('stock', { value: p.stock, inputmode: 'numeric' }), isNew ? 'Recorded as opening stock' : 'Changes are saved in the stock history'),
          field('Low-stock threshold', inp('low_stock', { value: p.low_stock, inputmode: 'numeric' }), 'Alert when stock is at or below this')),
        chk('active', 'Active (inactive products cannot be sold)', !!p.active), h('div', { class: 'form-error' }));
      const m = openModal({ title: isNew ? 'Add product' : 'Edit product', body: form, width: '560px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Save product', kind: 'primary', submit: 'product-form' }] });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await busy(m.el.querySelector('button[type=submit]'), async () => {
          try {
            await api('products:save', { ...collect(form), id: p.id });
            m.close(); toast(isNew ? 'Product added' : 'Product updated', 'ok'); await loadCats(); load();
          } catch (ex) { m.setError(ex.message); }
        });
      });
    }
    async function remove(p) {
      if (!(await confirmBox({ title: 'Delete product?', message: `Delete “${p.name}”?`, detail: 'Past invoices keep their details. If you only want to stop selling it, mark it Inactive instead.', confirmLabel: 'Delete', danger: true }))) return;
      try { await api('products:remove', { id: p.id }); toast('Product deleted', 'ok'); await loadCats(); load(); } catch (e) { toastError(e); }
    }


    async function importFlow() {
      let r;
      try { r = await api('products:importPick'); } catch (e) { toastError(e); return; }
      if (!r) return;
      const ok = r.created + r.updated;
      const body = [
        h('p', { style: { marginTop: 0 } }, `File: ${r.file} — ${r.total} rows checked. Nothing has been saved yet.`),
        h('div', { class: 'row wrap', style: { marginBottom: '10px' } }, chip(`${r.created} new`, 'ok'), chip(`${r.updated} updated (matched by code)`, 'warn'), chip(`${r.failed} will be skipped`, r.failed ? 'bad' : '')),
        h('p', { class: 'muted small' }, 'Columns found: ' + r.columns.join(', ') + '. For existing products, empty cells keep the current value. Changed stock is recorded in the stock history.'),
        r.errors.length ? h('div', { class: 'table-wrap', style: { maxHeight: '260px' } }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Row', 'Product', 'Problem'].map((t) => h('th', null, t)))),
          h('tbody', null, r.errors.map((e) => h('tr', null, h('td', null, String(e.row)), h('td', null, e.name || '—'), h('td', null, e.message)))))) : null,
        r.failed > r.errors.length ? h('p', { class: 'muted small' }, `Showing the first ${r.errors.length} problems.`) : null,
      ];
      openModal({ title: 'Import preview', width: '720px', body, actions: [{ label: 'Cancel', onClick: (m) => m.close() },
        { label: ok ? `Import ${ok} products` : 'Nothing to import', kind: 'primary', id: 'imp-go', onClick: (m, b) => { if (!ok) return; busy(b, async () => {
          try { const c = await api('products:importCommit'); m.close(); toast(`Imported: ${c.created} new, ${c.updated} updated${c.failed ? `, ${c.failed} skipped` : ''}`, 'ok'); await loadCats(); load(); } catch (e) { toastError(e); } }); } }] });
    }

    q.addEventListener('input', debounce(() => { st.q = q.value.trim(); st.offset = 0; load(); }, 200));
    cat.addEventListener('change', () => { st.category = cat.value; st.offset = 0; load(); });
    stat.addEventListener('change', () => { st.status = stat.value; st.offset = 0; load(); });
    await loadCats();
    root.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', null, 'Products'), h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => importFlow() }, 'Import CSV…'),
        h('button', { class: 'btn', onclick: async () => { try { const r = await api('products:importTemplate'); if (r.saved) toast('Template saved', 'ok'); } catch (e) { toastError(e); } } }, 'Download template'),
        h('button', { class: 'btn primary', onclick: () => edit(null) }, '＋ Add product'))),
      h('div', { class: 'toolbar' }, q, cat, stat),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null,
        ['Code / barcode', 'Name', 'Category', 'Selling price', 'Buying price', 'Stock', 'Status', ''].map((t, i) => h('th', { class: i === 3 || i === 4 || i === 5 ? 'num' : '' }, t)))), tbody)), pager);
    load();
  },
};
