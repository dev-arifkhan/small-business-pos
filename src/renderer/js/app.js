'use strict';
const NAV_ICON_PATHS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  billing: '<path d="M4 3h16v18l-3-2-3 2-3-2-3 2-4-2z"/><path d="M8 8h8M8 12h8M8 16h4"/>',
  products: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8M12 13v9"/>',
  inventory: '<path d="M3 7h18M5 7v13h14V7M8 7V4h8v3"/><path d="M9 11v5M15 11v5"/>',
  offers: '<path d="m20 13-7 7-10-10V3h7l10 10Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  sales: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.6-1.4-2.4 1.4-1.1a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z"/>'
};
function navIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
  const template = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  template.innerHTML = NAV_ICON_PATHS[name] || NAV_ICON_PATHS.dashboard;
  while (template.firstChild) svg.appendChild(template.firstChild);
  return svg;
}

window.App = {
  user: null, settings: null, cur: { code: 'INR', symbol: '₹' }, storeName: '', view: null, cleanup: null, idleTimer: null, viewRequest: 0,
  root: document.getElementById('app'),

  applySettings(s) {
    this.settings = s;
    this.cur = { code: s.currency_code, symbol: s.currency_symbol };
    this.storeName = s.store_name;
  },
  async refreshSettings() { this.applySettings(await api('settings:public')); const b = document.querySelector('.brand'); if (b) b.textContent = this.storeName; },

  async start() {
    try {
      const st = await api('app:status');
      this.storeName = st.storeName;
      if (!st.setupComplete) return Views.setup(this.root, (r) => this.signedIn(r));
      if (st.user) { this.user = st.user; this.applySettings(st.settings); return this.shell(); }
      Views.login(this.root, st.storeName, (r) => this.signedIn(r));
    } catch (e) {
      this.root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card auth-card' }, h('h2', null, 'Cannot start'), h('p', null, e.message))));
    }
  },
  signedIn(r) { this.user = r.user; this.applySettings(r.settings); this.shell(); },
  onSessionLost() { if (this.user) { this.user = null; this.teardown(); toast('Your session ended. Please sign in again.', 'error'); this.start(); } },
  teardown() { if (this.cleanup) { try { this.cleanup(); } catch (_) { /* ignore */ } this.cleanup = null; } clearTimeout(this.idleTimer); },

  async logout() { this.teardown(); try { await api('auth:logout'); } catch (_) { /* ignore */ } this.user = null; location.reload(); },

  nav() {
    const all = [['dashboard', 'Dashboard'], ['billing', 'Billing'], ['products', 'Products'], ['inventory', 'Inventory'], ['offers', 'Offers'],
      ['sales', this.user.role === 'owner' ? 'Sales history' : 'My sales'], ['settings', 'Settings']];
    return all.filter(([k]) => Views[k].roles.includes(this.user.role));
  },

  shell() {
    const items = this.nav();
    const content = h('main', { id: 'content' });
    const side = h('aside', { class: 'sidebar' }, h('div', { class: 'brand', title: this.storeName }, this.storeName),
      h('button', { class: 'btn primary', style: { width: '100%' }, onclick: () => this.navigate('billing') }, '＋ New sale  (F2)'),
      h('nav', { class: 'nav', 'aria-label': 'Main' }, items.map(([k, label], i) => h('button', { 'data-view': k, title: `Alt+${i + 1}`, onclick: () => this.navigate(k) }, h('span', { class: 'ico' }, navIcon(k)), label))),
      h('div', { class: 'side-user' }, h('div', null, h('b', null, this.user.display_name)), h('div', { class: 'muted' }, this.user.role === 'owner' ? 'Owner' : 'Cashier'),
        h('button', { class: 'btn sm', onclick: () => this.changePassword() }, 'Change password'), h('button', { class: 'btn sm', onclick: () => this.logout() }, 'Sign out')));
    this.root.replaceChildren(h('div', { class: 'shell' }, side, content));
    this.navigate(this.user.role === 'owner' ? 'dashboard' : 'billing');
    this.armIdle();
  },

  async navigate(name) {
    if (!Views[name] || !Views[name].roles.includes(this.user.role)) return;
    this.teardown(); this.armIdle();
    const request = ++this.viewRequest;
    document.querySelectorAll('.nav button').forEach((b) => {
      const active = b.dataset.view === name;
      b.classList.toggle('active', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const content = document.getElementById('content');
    const host = h('div', { class: 'view-host', 'aria-busy': 'true' });
    host.append(h('div', { class: 'page-head' }, h('div', { class: 'skeleton skeleton-heading' })),
      h('div', { class: 'stats' }, ...Array.from({ length: 4 }, () => h('div', { class: 'card skeleton-card' }, h('div', { class: 'skeleton skeleton-line' }), h('div', { class: 'skeleton skeleton-value' })))),
      h('div', { class: 'card skeleton-panel' }, h('div', { class: 'skeleton skeleton-line' }), h('div', { class: 'skeleton skeleton-line short' }), h('div', { class: 'skeleton skeleton-line' })));
    content.replaceChildren(host); this.view = name;
    try {
      const cleanup = await Views[name].render(host);
      if (request !== this.viewRequest) { if (typeof cleanup === 'function') cleanup(); return; }
      host.removeAttribute('aria-busy');
      if (typeof cleanup === 'function') this.cleanup = cleanup;
    } catch (e) {
      if (request !== this.viewRequest) return;
      host.removeAttribute('aria-busy');
      host.replaceChildren(h('section', { class: 'card view-error', role: 'alert' },
        h('h2', null, 'This page could not be loaded'),
        h('p', { class: 'muted' }, e && e.message ? e.message : 'An unexpected error occurred.'),
        h('button', { class: 'btn primary', onclick: () => this.navigate(name) }, 'Try again')));
    }
    content.scrollTop = 0;
  },

  armIdle() {
    clearTimeout(this.idleTimer);
    const mins = this.settings && this.settings.idle_logout_min;
    if (mins > 0 && this.user) this.idleTimer = setTimeout(() => this.logout(), mins * 60000);
  },

  changePassword() {
    const form = h('form', { id: 'mypw', novalidate: true }, field('Current password', inp('current', { type: 'password', autofocus: true, maxlength: 128 })),
      field('New password', inp('next', { type: 'password', minlength: 8, maxlength: 128 }), 'At least 8 characters'), field('Repeat new password', inp('again', { type: 'password', maxlength: 128 })), h('div', { class: 'form-error' }));
    const m = openModal({ title: 'Change password', body: form, width: '420px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Change password', kind: 'primary', submit: 'mypw' }] });
    form.addEventListener('submit', async (e) => { e.preventDefault(); const v = collect(form);
      if (v.next !== v.again) { m.setError('The new passwords do not match.'); return; }
      await busy(m.el.querySelector('button[type=submit]'), async () => { try { await api('auth:changePassword', { current: v.current, next: v.next }); m.close(); toast('Password changed', 'ok'); } catch (ex) { m.setError(ex.message); } }); });
  },
};

document.addEventListener('keydown', (e) => {
  if (!App.user) return;
  App.armIdle();
  if (document.getElementById('modals').children.length) return;
  if (e.altKey && e.key >= '1' && e.key <= '9') { const it = App.nav()[Number(e.key) - 1]; if (it) { e.preventDefault(); App.navigate(it[0]); } }
  else if (e.key === 'F2' && App.view !== 'billing') { e.preventDefault(); App.navigate('billing'); }
});
document.addEventListener('pointerdown', () => App.user && App.armIdle());
window.addEventListener('unhandledrejection', (e) => { e.preventDefault(); toastError(e.reason); });
App.start();
