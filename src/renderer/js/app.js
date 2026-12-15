'use strict';
window.App = {
  user: null, settings: null, cur: { code: 'INR', symbol: '₹' }, storeName: '', view: null, cleanup: null, idleTimer: null,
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
    const all = [['dashboard', 'Dashboard', '▦'], ['billing', 'Billing', '🧾'], ['products', 'Products', '📦'], ['inventory', 'Inventory', '📊'], ['offers', 'Offers', '🏷'],
      ['sales', this.user.role === 'owner' ? 'Sales history' : 'My sales', '🕘'], ['settings', 'Settings', '⚙']];
    return all.filter(([k]) => Views[k].roles.includes(this.user.role));
  },

  shell() {
    const items = this.nav();
    const content = h('main', { id: 'content' });
    const side = h('aside', { class: 'sidebar' }, h('div', { class: 'brand', title: this.storeName }, this.storeName),
      h('button', { class: 'btn primary', style: { width: '100%' }, onclick: () => this.navigate('billing') }, '＋ New sale  (F2)'),
      h('nav', { class: 'nav', 'aria-label': 'Main' }, items.map(([k, label, ico], i) => h('button', { 'data-view': k, title: `Alt+${i + 1}`, onclick: () => this.navigate(k) }, h('span', { class: 'ico', 'aria-hidden': 'true' }, ico), label))),
      h('div', { class: 'side-user' }, h('div', null, h('b', null, this.user.display_name)), h('div', { class: 'muted' }, this.user.role === 'owner' ? 'Owner' : 'Cashier'),
        h('button', { class: 'btn sm', onclick: () => this.changePassword() }, 'Change password'), h('button', { class: 'btn sm', onclick: () => this.logout() }, 'Sign out')));
    this.root.replaceChildren(h('div', { class: 'shell' }, side, content));
    this.navigate(this.user.role === 'owner' ? 'dashboard' : 'billing');
    this.armIdle();
  },

  async navigate(name) {
    if (!Views[name] || !Views[name].roles.includes(this.user.role)) return;
    this.teardown(); this.armIdle();
    document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    const content = document.getElementById('content');
    const host = h('div'); content.replaceChildren(host); this.view = name;
    try { const c = await Views[name].render(host); if (typeof c === 'function') this.cleanup = c; }
    catch (e) { host.replaceChildren(h('div', { class: 'banner bad' }, e.message)); }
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
