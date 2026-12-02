'use strict';
Views.offers = {
  title: 'Offers', roles: ['owner'],
  async render(root) {
    const tbody = h('tbody');
    const statusChip = (s) => ({ live: chip('Live now', 'ok'), scheduled: chip('Scheduled', 'warn'), expired: chip('Expired', 'bad'), disabled: chip('Disabled') }[s]);
    const period = (o) => (o.start_date || o.end_date ? `${o.start_date ? fmtDate(o.start_date + 'T12:00:00') : 'Any time'} → ${o.end_date ? fmtDate(o.end_date + 'T12:00:00') : 'No end'}` : 'Always');

    async function load() {
      try {
        const list = await api('offers:list');
        const cur = App.cur;
        tbody.replaceChildren(...(list.length ? list.map((o) => h('tr', null,
          h('td', null, h('b', null, o.name)),
          h('td', null, o.type === 'percent' ? `${Money.bpToStr(o.value)}% off` : o.type === 'fixed' ? `${Money.fmt(o.value, cur)} off${o.target === 'product' ? ' per unit' : ''}` : `Buy ${o.buy_qty} get ${o.get_qty} free`,
            h('div', { class: 'muted small' }, o.target === 'bill' ? `Whole bill${o.min_bill > 0 ? ` over ${Money.fmt(o.min_bill, cur)}` : ''}` : `On ${o.product_name || 'product'}`)),
          h('td', null, period(o)), h('td', null, statusChip(o.status)),
          h('td', { class: 'act' }, h('button', { class: 'btn sm', onclick: async () => { try { await api('offers:toggle', { id: o.id, active: !o.active }); load(); } catch (e) { toastError(e); } } }, o.active ? 'Disable' : 'Enable'), ' ',
            h('button', { class: 'btn sm', onclick: () => edit(o) }, 'Edit'), ' ', h('button', { class: 'btn sm danger', onclick: () => remove(o) }, 'Delete'))))
          : [emptyRow(5, 'No offers yet. Add a percentage, fixed-amount or Buy X Get Y offer.')]));
      } catch (e) { toastError(e); }
    }

    function edit(o) {
      const isNew = !o;
      o = o || { name: '', type: 'percent', target: 'bill', value: 1000, buy_qty: 1, get_qty: 1, min_bill: 0, active: 1 };
      const valueStr = o.type === 'percent' ? Money.bpToStr(o.value) : o.type === 'fixed' ? Money.toInput(o.value) : '';
      const type = sel('type', [['percent', 'Percentage off'], ['fixed', 'Fixed amount off'], ['bogo', 'Buy X Get Y free']], o.type);
      const target = sel('target', [['bill', 'The whole bill'], ['product', 'A specific product']], o.target);
      const picker = productPicker(o.product_id ? { id: o.product_id, name: o.product_name } : null);
      const valueLabel = h('span', null, 'Discount value');
      const valueInput = inp('value', { value: valueStr, inputmode: 'decimal' });
      const wTarget = field('Applies to', target); const wProduct = h('div', { class: 'field' }, h('span', null, 'Product'), picker.el);
      const wValue = h('label', { class: 'field' }, valueLabel, valueInput);
      const wBogo = h('div', { class: 'cols c2' }, field('Customer buys (quantity)', inp('buy_qty', { value: o.buy_qty || 1, inputmode: 'numeric' })), field('Customer gets free (quantity)', inp('get_qty', { value: o.get_qty || 1, inputmode: 'numeric' })));
      const wMin = field(`Minimum bill (${App.cur.symbol}, optional)`, inp('min_bill', { value: o.min_bill ? Money.toInput(o.min_bill) : '', inputmode: 'decimal' }));
      const sync = () => {
        const t = type.value;
        wTarget.classList.toggle('hidden', t === 'bogo');
        const prod = t === 'bogo' || target.value === 'product';
        wProduct.classList.toggle('hidden', !prod); wMin.classList.toggle('hidden', prod);
        wValue.classList.toggle('hidden', t === 'bogo'); wBogo.classList.toggle('hidden', t !== 'bogo');
        valueLabel.textContent = t === 'percent' ? 'Discount (%)' : `Discount amount (${App.cur.symbol})${target.value === 'product' ? ' per unit' : ''}`;
      };
      type.addEventListener('change', sync); target.addEventListener('change', sync); sync();
      const form = h('form', { id: 'offer-form', novalidate: true },
        field('Offer name', inp('name', { value: o.name, maxlength: 80, required: true, autofocus: true, placeholder: 'e.g. Festival 10% off' }), 'Shown to the cashier and on the invoice', true),
        field('Offer type', type), wTarget, wProduct, wValue, wBogo, wMin,
        h('div', { class: 'cols c2' }, field('Start date (optional)', inp('start_date', { type: 'date', value: o.start_date || '' })), field('End date (optional)', inp('end_date', { type: 'date', value: o.end_date || '' }), 'Offer is valid through this day')),
        chk('active', 'Enabled', !!o.active), h('div', { class: 'form-error' }));
      const m = openModal({ title: isNew ? 'Add offer' : 'Edit offer', body: form, width: '560px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Save offer', kind: 'primary', submit: 'offer-form' }] });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await busy(m.el.querySelector('button[type=submit]'), async () => {
          try {
            const v = collect(form);
            await api('offers:save', { ...v, id: o.id, product_id: picker.getId() });
            m.close(); toast('Offer saved', 'ok'); load();
          } catch (ex) { m.setError(ex.message); }
        });
      });
    }
    async function remove(o) {
      if (!(await confirmBox({ title: 'Delete offer?', message: `Delete “${o.name}”? Past invoices are not affected.`, confirmLabel: 'Delete', danger: true }))) return;
      try { await api('offers:remove', { id: o.id }); load(); } catch (e) { toastError(e); }
    }

    root.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', null, 'Offers & discounts'), h('button', { class: 'btn primary', onclick: () => edit(null) }, '＋ Add offer')),
      h('div', { class: 'banner info' }, 'Offers apply automatically at billing while they are enabled and inside their dates. By default discounts do not stack — the customer gets the single best discount. You can change this in Settings → Sales rules.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Offer', 'Discount', 'Valid', 'Status', ''].map((t) => h('th', null, t)))), tbody)));
    load();
  },
};
