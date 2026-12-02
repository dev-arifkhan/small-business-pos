'use strict';
Views.login = function renderLogin(root, storeName, onDone) {
  function drawSignIn() {
    const err = h('div', { class: 'form-error' });
    const user = inp('username', { required: true, autofocus: true, maxlength: 30 });
    const pass = inp('password', { type: 'password', required: true, maxlength: 128 });
    const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Sign in');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!user.value.trim() || !pass.value) { err.textContent = 'Enter your username and password.'; return; }
      try { await busy(btn, async () => { const r = await api('auth:login', { username: user.value, password: pass.value }); pass.value = ''; onDone(r); }); }
      catch (ex) { err.textContent = ex.message; pass.value = ''; pass.focus(); }
    } }, field('Username', user), field('Password', pass), err, btn,
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '10px' }, onclick: drawRecovery }, 'Forgot password?'));
    root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card auth-card' },
      h('h1', null, storeName || 'Small Business POS'), h('p', { class: 'muted', style: { margin: '2px 0 16px' } }, 'Sign in to continue'), form)));
    user.focus();
  }
  function drawRecovery() {
    const err = h('div', { class: 'form-error' });
    const username = inp('username', { required: true, maxlength: 30, autofocus: true });
    const code = inp('recoveryCode', { required: true, maxlength: 50, autocomplete: 'off' });
    const password = inp('password', { type: 'password', required: true, minlength: 8, maxlength: 128 });
    const confirm = inp('confirm', { type: 'password', required: true, maxlength: 128 });
    const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Reset password');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (password.value !== confirm.value) { err.textContent = 'The new passwords do not match.'; return; }
      try {
        await busy(btn, async () => {
          const result = await api('auth:recover', { username: username.value, recoveryCode: code.value, password: password.value });
          showReplacement(result.recoveryCode, 'Password reset complete');
        });
      } catch (ex) { err.textContent = ex.message; }
    } }, field('Owner username', username), field('One-time recovery code', code, 'Enter the code saved during setup or your latest code.'), 
      field('New password', password, 'At least 8 characters'), field('Confirm new password', confirm), err, btn,
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '8px' }, onclick: drawSignIn }, 'Back to sign in'));
    root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card auth-card' },
      h('h1', null, storeName || 'Small Business POS'), h('h2', null, 'Recover owner account'),
      h('p', { class: 'muted' }, 'Recovery works offline. Your code can be used only once.'), form)));
    username.focus();
  }
  function showReplacement(value, heading) {
    const code = h('div', { class: 'banner', style: { fontSize: '18px', fontWeight: '700', userSelect: 'all', overflowWrap: 'anywhere' } }, value);
    const note = h('p', { class: 'muted' }, 'This is your new one-time recovery code. Save it somewhere private. The previous code has been consumed. This code will not be shown again.');
    root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card auth-card' },
      h('h1', null, heading), note, code,
      h('button', { class: 'btn', style: { width: '100%', marginTop: '12px' }, onclick: async () => {
        try { await navigator.clipboard.writeText(value); toast('Recovery code copied', 'ok'); }
        catch (_) { toast('Select and copy the code manually.', 'error'); }
      } }, 'Copy recovery code'),
      h('button', { class: 'btn primary', style: { width: '100%', marginTop: '8px' }, onclick: drawSignIn }, 'Continue to sign in'))));
  }
  drawSignIn();
};
