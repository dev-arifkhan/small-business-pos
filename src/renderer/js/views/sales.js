'use strict';
Views.sales = {
  title: 'Sales', roles: ['owner', 'cashier'],
  async render(root) {
    const owner = App.user.role === 'owner';
    const st = { invoice: '', dateFrom: '', dateTo: '', method: '', status: '', offset: 0, limit: 50 };
    const tbody = h('tbody'); const totalsEl = h('div', { class: 'card', style: { marginBottom: '12px' } }); const pager = h('div', { class: 'pager' });
    const inv = h('input', { class: 'input', placeholder: 'Invoice number…', 'aria-label': 'Invoice number', style: { minWidth: '170px' } });
    const from = h('input', { class: 'input', type: 'date', 'aria-label': 'From date' }); const to = h('input', { class: 'input', type: 'date', 'aria-label': 'To date' });
    const method = sel('', [['', 'All payments'], ['Cash', 'Cash'], ['UPI', 'UPI'], ['Card', 'Card'], ['Other', 'Other']], '', { 'aria-label': 'Payment method' });
    const status = sel('', [['', 'All statuses'], ['completed', 'Completed'], ['voided', 'Voided']], '', { 'aria-label': 'Status' });
    const filters = () => ({ invoice: st.invoice, dateFrom: st.dateFrom, dateTo: st.dateTo, method: st.method, status: st.status });

    async function load() {
      try {
        const r = await api('sales:list', { ...filters(), limit: st.limit, offset: st.offset });
        const t = r.totals;
        totalsEl.replaceChildren(h('div', { class: 'row wrap', style: { gap: '28px' } },
          h('div', null, h('div', { class: 'muted small' }, 'Transactions'), h('b', { style: { fontSize: '20px' } }, String(t.count))),
          h('div', null, h('div', { class: 'muted small' }, 'Total sales (completed)'), h('b', { style: { fontSize: '20px' } }, money(t.total))),
          owner ? h('div', null, h('div', { class: 'muted small' }, 'Discounts given'), h('b', { style: { fontSize: '20px' } }, money(t.discounts))) : null,
          owner && App.settings.tax_enabled ? h('div', null, h('div', { class: 'muted small' }, 'Tax collected'), h('b', { style: { fontSize: '20px' } }, money(t.tax))) : null,
          t.voided ? h('div', null, h('div', { class: 'muted small' }, 'Voided'), h('b', { style: { fontSize: '20px' } }, String(t.voided))) : null,
          h('div', { class: 'grow' }, h('div', { class: 'muted small' }, 'By payment method'), h('div', { class: 'row wrap gap-s' }, r.byMethod.length ? r.byMethod.map((b) => chip(`${b.method}: ${money(b.total)} (${b.count})`)) : [h('span', { class: 'muted' }, '—')]))));
        tbody.replaceChildren(...(r.rows.length ? r.rows.map((s) => h('tr', { class: s.status === 'voided' ? 'voided' : '' },
          h('td', null, h('b', null, s.invoice_no)), h('td', { class: 'nowrap' }, fmtDateTime(s.created_at)), h('td', null, s.cashier_name), h('td', { class: 'num' }, String(s.item_count)),
          h('td', null, s.payment_method), h('td', { class: 'num' }, money(s.total)), h('td', null, s.status === 'voided' ? chip('Voided', 'bad') : chip('Completed', 'ok')),
          h('td', { class: 'act' }, h('button', { class: 'btn sm', onclick: () => view(s.id) }, 'View / Print')))) : [emptyRow(8, 'No sales match these filters.')]));
        const end = Math.min(st.offset + st.limit, t.count);
        pager.replaceChildren(h('span', null, `${t.count ? st.offset + 1 : 0}–${end} of ${t.count}`),
          h('button', { class: 'btn sm', disabled: st.offset === 0, onclick: () => { st.offset = Math.max(0, st.offset - st.limit); load(); } }, 'Previous'),
          h('button', { class: 'btn sm', disabled: end >= t.count, onclick: () => { st.offset += st.limit; load(); } }, 'Next'));
      } catch (e) { toastError(e); }
    }

    async function view(id) {
      try {
        const [sale, html] = await Promise.all([api('sales:get', { id }), api('sales:receiptHtml', { id })]);
        const frame = h('iframe', { class: 'receipt-frame', sandbox: '', title: `Receipt ${sale.invoice_no}`, srcdoc: html });
        const meta = h('dl', { class: 'kv' }, h('dt', null, 'Invoice'), h('dd', null, sale.invoice_no), h('dt', null, 'Date'), h('dd', null, fmtDateTime(sale.created_at)), h('dt', null, 'Cashier'), h('dd', null, sale.cashier_name),
          h('dt', null, 'Payment'), h('dd', null, sale.payment_method), h('dt', null, 'Total'), h('dd', null, money(sale.total)), h('dt', null, 'Status'), h('dd', null, sale.status === 'voided' ? 'Voided' : 'Completed'));
        const side = h('div', null, meta);
        if (sale.status === 'voided') side.append(h('div', { class: 'banner bad', style: { marginTop: '12px' } }, `Voided by ${sale.voided_by} on ${fmtDateTime(sale.voided_at)}: ${sale.void_reason}`));
        const m = openModal({ title: `Invoice ${sale.invoice_no}`, width: '900px',
          body: h('div', { style: { display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: '18px' } }, frame, side),
          actions: [
            owner && sale.status === 'completed' ? { label: 'Void sale…', kind: 'danger', onClick: () => voidSale(sale, m) } : null,
            { label: 'Save PDF', onClick: (mm, b) => busy(b, async () => { try { const r = await api('sales:savePdf', { id }); if (r.saved) toast('PDF saved', 'ok'); } catch (e) { toastError(e); } }) },
            { label: 'Print', kind: 'primary', onClick: (mm, b) => busy(b, async () => { try { const r = await api('sales:print', { id }); if (r.printed) toast('Sent to printer', 'ok'); } catch (e) { toastError(e); } }) },
            { label: 'Close', onClick: (mm) => mm.close() }].filter(Boolean) });
      } catch (e) { toastError(e); }
    }

    function voidSale(sale, parent) {
      const reason = h('textarea', { class: 'input', name: 'reason', maxlength: 200, required: true, autofocus: true, placeholder: 'e.g. Customer returned the goods' });
      const form = h('form', { id: 'void-form', novalidate: true }, h('p', { style: { marginTop: 0 } }, `Voiding ${sale.invoice_no} keeps the invoice on record, marks it as VOID and puts the items back in stock. This cannot be undone.`),
        field('Reason (required)', reason, null, true), h('div', { class: 'form-error' }));
      const m = openModal({ title: 'Void sale', body: form, width: '460px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Void this sale', kind: 'danger solid', submit: 'void-form' }] });
      form.addEventListener('submit', async (e) => { e.preventDefault();
        await busy(m.el.querySelector('button[type=submit]'), async () => {
          try { await api('sales:void', { id: sale.id, reason: reason.value }); m.close(); parent.close(); toast('Sale voided', 'ok'); load(); } catch (ex) { m.setError(ex.message); }
        }); });
    }

    function apply() { st.invoice = inv.value.trim(); st.dateFrom = from.value; st.dateTo = to.value; st.method = method.value; st.status = status.value; st.offset = 0; load(); }
    inv.addEventListener('input', debounce(apply, 250));
    [from, to, method, status].forEach((el) => el.addEventListener('change', apply));

    root.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', null, owner ? 'Sales history' : 'My sales today'),
        owner ? h('button', { class: 'btn', onclick: (e) => busy(e.currentTarget, async () => { try { const r = await api('sales:exportCsv', filters()); if (r.saved) toast(`Exported ${r.count} sales`, 'ok'); } catch (ex) { toastError(ex); } }) }, 'Export CSV') : null),
      h('div', { class: 'toolbar' }, inv, owner ? [h('span', { class: 'muted' }, 'From'), from, h('span', { class: 'muted' }, 'to'), to] : null, method, status,
        owner ? h('button', { class: 'btn sm', onclick: () => { inv.value = ''; from.value = ''; to.value = ''; method.value = ''; status.value = ''; apply(); } }, 'Reset') : null),
      owner ? null : h('div', { class: 'banner info' }, 'Cashiers can see and reprint their own sales from today. Ask the owner for older records.'),
      totalsEl, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Invoice', 'Date / time', 'Cashier', 'Items', 'Payment', 'Total', 'Status', ''].map((t, i) => h('th', { class: i === 3 || i === 5 ? 'num' : '' }, t)))), tbody)), pager);
    load();
  },
};
