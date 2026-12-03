'use strict';
Views.dashboard = {
  title: 'Dashboard', roles: ['owner'],
  async render(root) {
    const d = await api('dashboard:get');
    const stat = (label, value, cls) => h('div', { class: 'card stat ' + (cls || '') }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value));
    const banners = [];
    if (d.backup.error) banners.push(h('div', { class: 'banner bad' }, `The last automatic backup failed: ${d.backup.error.replace(/^\S+ — /, '')} Open Settings → Backup & Restore to fix this.`));
    else if (d.backup.enabled && !d.backup.last) banners.push(h('div', { class: 'banner info' }, 'No automatic backup has run yet. It will run shortly after the app starts; you can also back up now in Settings → Backup & Restore.'));

    const recent = h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Invoice', 'Time', 'Payment', 'Total'].map((t, i) => h('th', { class: i === 3 ? 'num' : '' }, t)))),
      h('tbody', null, d.recent.length ? d.recent.map((s) => h('tr', { class: s.status === 'voided' ? 'voided' : '' },
        h('td', null, s.invoice_no), h('td', null, fmtDateTime(s.created_at)), h('td', null, s.payment_method), h('td', { class: 'num' }, money(s.total)))) : [emptyRow(4, 'No sales yet — start with a new sale.')]));
    const low = d.lowStock.items.length ? h('table', { class: 'table' }, h('tbody', null, d.lowStock.items.map((p) => h('tr', null,
      h('td', null, p.name, p.code ? h('div', { class: 'muted small' }, p.code) : null), h('td', { class: 'num' }, chip(p.stock <= 0 ? 'Out of stock' : `${p.stock} left`, p.stock <= 0 ? 'bad' : 'warn'))))))
      : h('div', { class: 'empty' }, 'All products are above their low-stock level.');
    const top = d.top.length ? h('table', { class: 'table' }, h('tbody', null, d.top.map((t, i) => h('tr', null,
      h('td', null, `${i + 1}. ${t.name}`), h('td', { class: 'num' }, `${t.qty} sold`), h('td', { class: 'num' }, money(t.revenue)))))) : h('div', { class: 'empty' }, 'Top sellers will appear after your first sales.');

    root.replaceChildren(
      h('div', { class: 'page-head' }, h('h1', null, 'Dashboard'),
        h('button', { class: 'btn primary lg', onclick: () => App.navigate('billing') }, '＋ New sale')),
      ...banners,
      h('div', { class: 'stats' },
        stat('Today’s revenue', money(d.today.total)), stat('Today’s gross profit', money(d.today.profit || 0), 'profit-stat'), stat('Transactions today', String(d.today.count)),
        stat('Products', `${d.products.active}`, ''), stat('Low-stock items', String(d.lowStock.count), d.lowStock.count ? 'warn' : '')),
      d.today.uncostedLines ? h('div', { class: 'banner info' }, `${d.today.uncostedLines} sold product line(s) have no buying price recorded; their profit is excluded until costs are added.`) : null,
      h('div', { class: 'two' },
        h('div', null, h('div', { class: 'card' }, h('h3', null, 'Recent transactions'), h('div', { class: 'table-wrap', style: { boxShadow: 'none' } }, recent))),
        h('div', { class: 'col' }, h('div', { class: 'card', style: { marginBottom: '14px' } }, h('h3', null, 'Low stock'), low),
          h('div', { class: 'card' }, h('h3', null, 'Most sold (last 30 days)'), top))));
  },
};
