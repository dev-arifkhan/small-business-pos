'use strict';
Views.billing = {
  title: 'Billing', roles: ['owner', 'cashier'],
  render(root) {
    const st = { cart: [], token: uid(), quote: null, results: [], sel: 0, bill: { type: 'percent', value: '' }, seq: 0, query: '' };

    // ----- elements -----
    const search = h('input', { class: 'input search-big', placeholder: 'Search by product name or barcode…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Search products' });
    const resultsEl = h('div', { class: 'results', role: 'listbox' });
    const offersEl = h('div', { class: 'offers-strip hidden' });
    const cartBody = h('div', { class: 'cart-body' });
    const totalsEl = h('div', { class: 'totals' });
    const countEl = h('span', { class: 'muted' });
    const clearBtn = h('button', { class: 'btn danger', onclick: () => clearCart() }, 'Cancel sale (F8)');
    const payBtn = h('button', { class: 'btn good lg', onclick: () => openCheckout() }, 'Charge (F9)');

    root.replaceChildren(h('div', { class: 'bill' },
      h('div', { class: 'bill-left' }, offersEl, search, h('div', { class: 'hint-keys', style: { marginTop: '6px' } }, [h('kbd', null, 'F2'), ' search  ·  ', h('kbd', null, '↑'), h('kbd', null, '↓'), ' choose  ·  ', h('kbd', null, 'Enter'), ' add  ·  scan or type a barcode and press Enter']), resultsEl),
      h('div', { class: 'bill-right' }, h('div', { class: 'card cart' },
        h('div', { class: 'cart-head' }, h('h3', { style: { margin: 0 } }, 'Current sale'), countEl),
        cartBody, totalsEl, h('div', { class: 'bill-actions' }, clearBtn, payBtn)))));

    // ----- data -----
    const cur = () => App.settings;
    const payload = () => ({
      items: st.cart.map((c) => ({ productId: c.productId, qty: c.qty, discount: c.discount })),
      billDiscount: st.bill.value !== '' ? { type: st.bill.type, value: st.bill.value } : null,
    });

    async function loadResults() {
      const q = search.value.trim(); st.query = q;
      try { const rows = await api('products:search', { q }); if (q !== search.value.trim()) return; st.results = rows; st.sel = 0; drawResults(); } catch (e) { toastError(e); }
    }
    const loadResultsSoon = debounce(loadResults, 130);

    function drawResults() {
      if (!st.results.length) { resultsEl.replaceChildren(h('div', { class: 'empty' }, st.query ? 'No product matches that search.' : 'No products yet. Ask the owner to add products.')); return; }
      resultsEl.replaceChildren(...st.results.map((p, i) => {
        const out = p.stock <= 0 && !cur().allow_negative_stock;
        return h('button', { class: 'res' + (i === st.sel ? ' sel' : '') + (out ? ' out' : ''), role: 'option', 'data-i': i, type: 'button', onclick: () => { addProduct(p); search.focus(); } },
          h('div', null, h('div', { class: 'nm' }, p.name), h('div', { class: 'meta' }, [p.code ? `Code ${p.code}` : 'No code', p.category ? ` · ${p.category}` : '', ` · ${out ? 'Out of stock' : p.stock + ' in stock'}`])),
          h('div', { class: 'nm mono' }, money(p.price)));
      }));
    }

    function addProduct(p) {
      if (p.stock <= 0 && !cur().allow_negative_stock) { toast(`"${p.name}" is out of stock.`, 'error'); return; }
      const ex = st.cart.find((c) => c.productId === p.id);
      if (ex) ex.qty += 1; else st.cart.push({ productId: p.id, name: p.name, code: p.code, qty: 1, discount: null });
      refresh();
    }
    function setQty(c, n) {
      if (!Number.isFinite(n) || n < 1) { st.cart = st.cart.filter((x) => x !== c); } else c.qty = Math.min(Math.floor(n), 100000);
      refresh();
    }

    async function refresh() {
      const my = ++st.seq;
      if (!st.cart.length) { st.quote = null; st.bill.value = ''; draw(); return; }
      draw();                                   // immediate (stale) paint, then authoritative totals
      try {
        const q = await api('sales:quote', payload());
        if (my !== st.seq) return;
        st.quote = q; draw();
      } catch (e) {
        if (my !== st.seq) return;
        toastError(e);
        const m = /no longer exists|inactive/.test(e.message);
        if (m) { st.cart = []; st.quote = null; draw(); }
      }
    }

    // ----- drawing -----
    function draw() {
      const q = st.quote;
      const lines = st.cart.map((c) => ({ c, l: q ? q.lines.find((x) => x.productId === c.productId) : null }));
      const itemCount = st.cart.reduce((s, c) => s + c.qty, 0);
      countEl.textContent = itemCount ? `${st.cart.length} item${st.cart.length > 1 ? 's' : ''} · ${itemCount} unit${itemCount > 1 ? 's' : ''}` : '';
      if (!st.cart.length) {
        cartBody.replaceChildren(h('div', { class: 'empty', style: { padding: '60px 20px' } }, 'Cart is empty. Search for a product and press Enter to add it.'));
      } else {
        cartBody.replaceChildren(h('table', null,
          h('thead', null, h('tr', null, h('th', null, 'Item'), h('th', { class: 'right' }, 'Price'), h('th', { class: 'center' }, 'Qty'), h('th', { class: 'right' }, 'Subtotal'), h('th', null, ''))),
          h('tbody', null, lines.map(({ c, l }) => {
            const qty = h('input', { value: String(c.qty), inputmode: 'numeric', 'aria-label': `Quantity for ${c.name}` });
            const commit = () => { const n = parseInt(qty.value, 10); if (n !== c.qty) setQty(c, n); else qty.value = String(c.qty); };
            qty.addEventListener('change', commit);
            qty.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); search.focus(); } });
            qty.addEventListener('focus', () => qty.select());
            return h('tr', null,
              h('td', null, h('div', { style: { fontWeight: 600 } }, c.name), c.code ? h('div', { class: 'muted small' }, c.code) : null,
                l && l.discount > 0 ? h('div', { class: 'line-disc' }, `${l.discountLabel || 'Discount'}: -${money(l.discount)}`) : null,
                l && l.insufficient ? h('div', { class: 'line-warn' }, `Only ${Math.max(l.stock, 0)} in stock`) : null),
              h('td', { class: 'right mono' }, l ? money(l.unitPrice) : '…'),
              h('td', { class: 'center' }, h('span', { class: 'qty' }, h('button', { type: 'button', 'aria-label': 'Decrease', onclick: () => setQty(c, c.qty - 1) }, '−'), qty,
                h('button', { type: 'button', 'aria-label': 'Increase', onclick: () => setQty(c, c.qty + 1) }, '+'))),
              h('td', { class: 'right mono' }, l ? [l.discount > 0 ? h('div', { class: 'muted small', style: { textDecoration: 'line-through' } }, money(l.gross)) : null, money(l.net)] : '…'),
              h('td', { class: 'right nowrap' },
                h('button', { class: 'btn sm', type: 'button', title: 'Discount this item', onclick: () => lineDiscount(c) }, c.discount ? '% ✓' : '%'), ' ',
                h('button', { class: 'icon-btn', type: 'button', title: 'Remove', 'aria-label': `Remove ${c.name}`, onclick: () => setQty(c, 0) }, '✕')));
          }))));
      }
      drawTotals();
      const blocked = !st.cart.length || !q || !!q.blocked;
      payBtn.disabled = blocked;
      clearBtn.disabled = !st.cart.length;
      payBtn.textContent = q && st.cart.length ? `Charge ${money(q.total)} (F9)` : 'Charge (F9)';
    }

    function drawTotals() {
      const q = st.quote;
      const row = (label, val, cls) => h('div', { class: 'tr ' + (cls || '') }, h('span', null, label), h('span', { class: 'mono' }, val));
      const bt = h('select', { class: 'input', style: { width: '64px', padding: '4px' }, 'aria-label': 'Bill discount type', onchange: (e) => { st.bill.type = e.target.value; if (st.bill.value !== '') refresh(); } },
        h('option', { value: 'percent', selected: st.bill.type === 'percent' }, '%'), h('option', { value: 'fixed', selected: st.bill.type === 'fixed' }, cur().currency_symbol));
      const bv = h('input', { class: 'input', style: { width: '90px', padding: '4px 8px' }, value: st.bill.value, inputmode: 'decimal', placeholder: '0', 'aria-label': 'Bill discount value' });
      bv.addEventListener('change', () => { st.bill.value = bv.value.trim(); refresh(); });
      bv.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); bv.blur(); search.focus(); } });
      const kids = [];
      if (q && st.cart.length) {
        kids.push(row('Subtotal', money(q.subtotal)));
        if (q.lineDiscount > 0) kids.push(row('Item discounts', '-' + money(q.lineDiscount), 'line-disc'));
        kids.push(h('div', { class: 'tr' }, h('span', null, 'Bill discount ', bt, ' ', bv), h('span', { class: 'mono line-disc' }, q.billDiscount > 0 ? `-${money(q.billDiscount)}${q.billDiscountLabel && q.billDiscountLabel !== 'Manual discount' ? ' (' + q.billDiscountLabel + ')' : ''}` : '')));
        if (q.taxName) kids.push(row(q.taxInclusive ? `Includes ${q.taxName}` : q.taxName, money(q.tax), 'muted small'));
        kids.push(row('Total payable', money(q.total), 'grand'));
        for (const n of q.notes) kids.push(h('div', { class: 'small', style: { color: '#92400e', marginTop: '4px' } }, n));
        if (q.blocked) kids.push(h('div', { class: 'form-error' }, q.blocked));
      } else kids.push(row('Total payable', money(0), 'grand'));
      totalsEl.replaceChildren(...kids);
    }

    // ----- actions -----
    function lineDiscount(c) {
      const type = sel('type', [['percent', 'Percent (%)'], ['fixed', `Amount (${cur().currency_symbol}) off the line`]], c.discount ? c.discount.type : 'percent');
      const value = inp('value', { value: c.discount ? c.discount.value : '', inputmode: 'decimal', autofocus: true });
      const form = h('form', { id: 'disc-form', onsubmit: (e) => { e.preventDefault(); apply(); } }, h('p', { class: 'muted small', style: { marginTop: 0 } }, c.name),
        field('Discount type', type), field('Discount value', value), h('div', { class: 'form-error' }));
      let m;
      const apply = () => {
        const v = value.value.trim();
        if (v && !(type.value === 'percent' ? Money.parsePercent(v) : Money.parse(v))) { m.setError('Enter a valid discount value.'); return; }
        c.discount = v ? { type: type.value, value: v } : null; m.close(); refresh(); search.focus();
      };
      m = openModal({ title: 'Item discount', body: form, width: '400px', actions: [
        c.discount ? { label: 'Remove discount', kind: 'danger', onClick: () => { c.discount = null; m.close(); refresh(); } } : { label: 'Cancel', onClick: (mm) => mm.close() },
        { label: 'Apply', kind: 'primary', submit: 'disc-form' }] });
    }

    async function clearCart(silent) {
      if (!st.cart.length) return;
      if (!silent && !(await confirmBox({ title: 'Cancel this sale?', message: 'The items in the cart will be removed. Nothing has been saved yet.', confirmLabel: 'Cancel sale', danger: true }))) { search.focus(); return; }
      st.cart = []; st.quote = null; st.bill = { type: 'percent', value: '' }; st.token = uid(); refresh(); search.focus();
    }

    function openCheckout() {
      const q = st.quote;
      if (!st.cart.length || !q || q.blocked) return;
      let method = 'Cash';
      const sym = cur().currency_symbol;
      const recv = h('input', { class: 'input', style: { fontSize: '22px', textAlign: 'right' }, inputmode: 'decimal', placeholder: Money.toInput(q.total), 'aria-label': 'Amount received', autofocus: true });
      const change = h('div', { class: 'change-box' });
      const quick = h('div', { class: 'seg-group', style: { margin: '8px 0' } });
      const cashBox = h('div', null, field(`Amount received (${sym})`, recv), quick, change);
      const err = h('div', { class: 'form-error' });
      const methods = ['Cash', 'UPI', 'Card', 'Other'];
      const segs = h('div', { class: 'seg-group', role: 'radiogroup', 'aria-label': 'Payment method' }, methods.map((mth, i) =>
        h('button', { type: 'button', class: 'seg' + (mth === method ? ' on' : ''), role: 'radio', 'aria-checked': mth === method ? 'true' : 'false', title: `Alt+${i + 1}`, onclick: () => pick(mth) }, mth)));

      function suggestions() {
        const set = new Set();
        for (const step of [10, 50, 100, 500, 1000]) { const v = Math.ceil(q.total / (step * 100)) * step * 100; if (v >= q.total) set.add(v); }
        return [...set].slice(0, 4);
      }
      function drawCash() {
        quick.replaceChildren(h('button', { type: 'button', class: 'seg', onclick: () => { recv.value = Money.toInput(q.total); drawCash(); } }, 'Exact'),
          ...suggestions().filter((v) => v !== q.total).map((v) => h('button', { type: 'button', class: 'seg', onclick: () => { recv.value = Money.toInput(v); drawCash(); } }, money(v).replace(/\.00$/, ''))));
        const got = recv.value.trim() === '' ? q.total : Money.parse(recv.value);
        if (got == null) { change.className = 'change-box short'; change.textContent = 'Enter a valid amount'; return; }
        if (got < q.total) { change.className = 'change-box short'; change.textContent = `Short by ${money(q.total - got)}`; } else { change.className = 'change-box'; change.textContent = `Change due: ${money(got - q.total)}`; }
      }
      function pick(mth) {
        method = mth; segs.querySelectorAll('.seg').forEach((b) => { const on = b.textContent === mth; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
        cashBox.classList.toggle('hidden', mth !== 'Cash'); err.textContent = '';
        if (mth === 'Cash') recv.focus();
      }
      recv.addEventListener('input', drawCash);

      const body = h('form', { id: 'checkout-form', novalidate: true },
        h('div', { class: 'muted center' }, `${st.cart.reduce((s, c) => s + c.qty, 0)} units · subtotal ${money(q.subtotal)}${q.discountTotal ? ` · discounts -${money(q.discountTotal)}` : ''}${q.taxName ? ` · ${q.taxInclusive ? 'incl. ' : ''}${q.taxName} ${money(q.tax)}` : ''}`),
        h('div', { class: 'big-total' }, money(q.total)), field('Payment method', segs), cashBox, err);
      let m;
      const confirmBtn = { label: 'Complete sale', kind: 'good lg', submit: 'checkout-form' };
      m = openModal({ title: 'Checkout', body, width: '500px', actions: [{ label: 'Back to cart', onClick: (mm) => { mm.close(); search.focus(); } }, confirmBtn],
        onClose: () => document.removeEventListener('keydown', altKeys, true) });
      const altKeys = (e) => { if (e.altKey && e.key >= '1' && e.key <= '4') { e.preventDefault(); pick(methods[Number(e.key) - 1]); } };
      document.addEventListener('keydown', altKeys, true);
      drawCash();

      body.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = m.el.querySelector('button[type=submit]');
        err.textContent = '';
        if (method === 'Cash' && recv.value.trim() !== '' && Money.parse(recv.value) == null) { err.textContent = 'Enter a valid amount received.'; return; }
        await busy(btn, async () => {
          try {
            const r = await api('sales:checkout', { ...payload(), clientToken: st.token, payment: { method, received: method === 'Cash' ? recv.value.trim() : '' } });
            m.close();
            st.cart = []; st.quote = null; st.bill = { type: 'percent', value: '' }; st.token = uid();
            refresh(); done(r.sale);
          } catch (ex) { err.textContent = ex.message; refresh(); }
        });
      });
    }

    function done(sale) {
      if (cur().auto_print) api('sales:print', { id: sale.id }).catch(toastError);
      const m = openModal({
        title: 'Sale complete', width: '440px', closable: false,
        body: [h('div', { class: 'center' }, h('div', { class: 'chip ok' }, '✓ Saved'), h('h2', { style: { margin: '8px 0 2px' } }, sale.invoice_no), h('div', { class: 'big-total', style: { marginBottom: 0 } }, money(sale.total)),
          h('div', { class: 'muted' }, `${sale.payment_method}${sale.payment_method === 'Cash' ? ` · received ${money(sale.amount_received)}` : ''}`)),
          sale.change_due > 0 ? h('div', { class: 'change-box' }, `Change to return: ${money(sale.change_due)}`) : null],
        actions: [
          { label: 'Print receipt', onClick: (mm, b) => busy(b, () => api('sales:print', { id: sale.id }).catch(toastError)) },
          { label: 'Save PDF', onClick: (mm, b) => busy(b, async () => { try { const r = await api('sales:savePdf', { id: sale.id }); if (r.saved) toast('PDF saved', 'ok'); } catch (e) { toastError(e); } }) },
          { label: 'New sale', kind: 'primary', id: 'new-sale', onClick: (mm) => { mm.close(); search.focus(); } }],
      });
      setTimeout(() => { const b = document.getElementById('new-sale'); if (b) b.focus(); }, 20);
      void m;
    }

    // ----- keyboard -----
    search.addEventListener('input', loadResultsSoon);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!st.results.length) return;
        st.sel = (st.sel + (e.key === 'ArrowDown' ? 1 : -1) + st.results.length) % st.results.length; drawResults();
        const el = resultsEl.querySelector(`[data-i="${st.sel}"]`); if (el) el.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const q = search.value.trim().toLowerCase(); if (!q) return;
        const exact = st.results.find((p) => p.code && p.code.toLowerCase() === q);
        const pick = exact || st.results[st.sel];
        if (pick && st.query === search.value.trim()) { addProduct(pick); search.value = ''; loadResults(); }
        else if (!pick) toast('No product found for that search.', 'error');
        else loadResults().then(() => { const p2 = st.results.find((p) => p.code && p.code.toLowerCase() === q) || st.results[0]; if (p2) { addProduct(p2); search.value = ''; loadResults(); } });
      } else if (e.key === 'Escape') { search.value = ''; loadResults(); }
    });
    const onKey = (e) => {
      if (document.getElementById('modals').children.length) return;
      if (e.key === 'F2') { e.preventDefault(); search.focus(); search.select(); }
      else if (e.key === 'F8') { e.preventDefault(); clearCart(); }
      else if (e.key === 'F9') { e.preventDefault(); openCheckout(); }
    };
    document.addEventListener('keydown', onKey);

    // ----- boot -----
    api('offers:active').then((list) => {
      if (!list.length) return;
      offersEl.textContent = 'Active offers: ' + list.map((o) => `${o.name} — ${o.summary}`).join('  •  ');
      offersEl.classList.remove('hidden');
    }).catch(() => {});
    draw(); loadResults(); search.focus();
    return () => { document.removeEventListener('keydown', onKey); };
  },
};
