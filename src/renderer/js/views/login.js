'use strict';
Views.login = function renderLogin(root, storeName, onDone) {
  const err = h('div', { class: 'form-error' });
  const user = inp('username', { required: true, autofocus: true, maxlength: 30 });
  const pass = inp('password', { type: 'password', required: true, maxlength: 128 });
  const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Sign in');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!user.value.trim() || !pass.value) { err.textContent = 'Enter your username and password.'; return; }
    try {
      await busy(btn, async () => { const r = await api('auth:login', { username: user.value, password: pass.value }); pass.value = ''; onDone(r); });
    } catch (ex) { err.textContent = ex.message; pass.value = ''; pass.focus(); }
  } }, field('Username', user), field('Password', pass), err, btn);
  root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card auth-card' },
    h('h1', null, storeName || 'Small Business POS'), h('p', { class: 'muted', style: { margin: '2px 0 16px' } }, 'Sign in to continue'), form)));
  user.focus();
};
