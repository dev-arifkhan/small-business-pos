'use strict';
Views.login = function renderLogin(root, storeName, onDone) {
  function card(title, subtitle, body) {
    root.replaceChildren(h('div', { class: 'center-page auth-page' }, h('section', { class: 'auth-brand' },
      h('div', { class: 'auth-mark', 'aria-label': 'Small Business POS' }, 'POS'), h('div', { class: 'auth-eyebrow' }, 'RETAIL OPERATIONS'),
      h('h1', null, storeName || 'Small Business POS'), h('p', null, 'A clearer view of your business. Faster checkout, smarter inventory, and secure operations in one place.'),
      h('div', { class: 'auth-brand-foot' }, 'Secure local-first point of sale')),
      h('div', { class: 'card auth-card' }, h('div', { class: 'auth-kicker' }, 'ACCOUNT ACCESS'), h('h2', null, title),
      subtitle ? h('p', { class: 'muted auth-subtitle' }, subtitle) : null, body))));
  }
  function drawSignIn() {
    const err = h('div', { class: 'form-error' });
    const user = inp('username', { required: true, autofocus: true, maxlength: 254, placeholder: 'name@example.com' });
    const pass = inp('password', { type: 'password', required: true, maxlength: 128, autocomplete: 'current-password' });
    const reveal = h('button', { class: 'password-toggle', type: 'button', 'aria-label': 'Show password', onclick: () => { const show = pass.type === 'password'; pass.type = show ? 'text' : 'password'; reveal.textContent = show ? 'Hide' : 'Show'; reveal.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); } }, 'Show');
    const passWrap = h('div', { class: 'password-wrap' }, pass, reveal);
    const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Sign in');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!user.value.trim() || !pass.value) { err.textContent = 'Enter your email address and password.'; return; }
      try { await busy(btn, async () => { const r = await api('auth:login', { username: user.value.trim(), password: pass.value }); pass.value = ''; onDone(r); }); }
      catch (ex) { err.textContent = ex.message; pass.value = ''; pass.focus(); }
    } }, field('Email address / existing username', user), field('Password', passWrap), err, btn,
      h('div', { class: 'auth-signup-link' }, h('span', { class: 'muted' }, 'New to this store?'), h('button', { class: 'text-button', type: 'button', onclick: drawSignup }, 'Create a staff account')),
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '8px' }, onclick: drawEmailRecovery }, 'Forgot password? Reset by email OTP'),
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '6px' }, onclick: drawRecovery }, 'Use offline recovery code'),
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '6px' }, onclick: drawLinkEmail }, 'Link email to my existing account'));
    card('Sign in', 'Use your verified email address and password.', form);
    user.focus();
  }
  function drawSignup() {
    const err = h('div', { class: 'form-error' });
    const name = inp('display_name', { required: true, maxlength: 100, autocomplete: 'name' });
    const email = inp('email', { type: 'email', required: true, maxlength: 254, autocomplete: 'email' });
    const password = inp('password', { type: 'password', required: true, minlength: 8, maxlength: 128, autocomplete: 'new-password' });
    const confirm = inp('confirm', { type: 'password', required: true, maxlength: 128, autocomplete: 'new-password' });
    const otp = inp('otp', { required: true, maxlength: 6, inputmode: 'numeric', placeholder: '6-digit code' });
    const reveal = h('button', { class: 'password-toggle', type: 'button', onclick: () => { const show = password.type === 'password'; password.type = show ? 'text' : 'password'; reveal.textContent = show ? 'Hide' : 'Show'; } }, 'Show');
    const pw = h('div', { class: 'password-wrap' }, password, reveal);
    const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Verify email & create account');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (password.value.length < 8) { err.textContent = 'Password must be at least 8 characters.'; return; }
      if (password.value !== confirm.value) { err.textContent = 'Passwords do not match.'; return; }
      try {
        await busy(btn, async () => {
          const address = email.value.trim().toLowerCase();
          await api('auth:otp:verify', { email: address, purpose: 'signup', code: otp.value.trim() });
          const r = await api('auth:register', { display_name: name.value.trim(), email: address, password: password.value });
          password.value = confirm.value = '';
          onDone({ user: r, settings: await api('settings:public') });
        });
      } catch (ex) { err.textContent = ex.message; }
    } }, field('Full name', name), field('Business', inp('business', { value: storeName || 'Your store', disabled: true })),
      field('Email address', email),
      field('Verification code', h('div', { class: 'row' }, h('div', { class: 'grow' }, otp), h('button', { class: 'btn', type: 'button', onclick: async (e) => {
        err.textContent = '';
        try { await busy(e.currentTarget, async () => { await api('auth:otp:send', { email: email.value.trim(), purpose: 'signup' }); toast('Verification code sent.', 'ok'); }); }
        catch (ex) { err.textContent = ex.message; }
      } }, 'Send code'))),
      field('Password', pw, 'At least 8 characters'), field('Confirm password', confirm), err, btn,
      h('div', { class: 'auth-signup-link' }, h('span', { class: 'muted' }, 'Already have an account?'), h('button', { class: 'text-button', type: 'button', onclick: drawSignIn }, 'Sign in')));
    card('Create your account', 'Create a cashier account for the existing business. Owners manage staff permissions.', form);
    name.focus();
  }
  function drawLinkEmail() {
    const err = h('div', { class: 'form-error' });
    const username = inp('username', { required: true, maxlength: 254, autofocus: true });
    const oldPassword = inp('oldPassword', { type: 'password', required: true, maxlength: 128 });
    const email = inp('email', { type: 'email', required: true, maxlength: 254 });
    const mobile = inp('mobile', { required: true, maxlength: 20, inputmode: 'tel' });
    const otp = inp('otp', { required: true, maxlength: 6, inputmode: 'numeric', placeholder: '6-digit code' });
    const send = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      err.textContent = '';
      try { await busy(send, async () => { await api('auth:otp:send', { email: email.value.trim(), purpose: 'link' }); toast('Verification code sent.', 'ok'); }); }
      catch (ex) { err.textContent = ex.message; }
    } }, 'Send OTP');
    const verify = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      err.textContent = '';
      try { await busy(verify, async () => { await api('auth:otp:verify', { email: email.value.trim(), purpose: 'link', code: otp.value.trim() }); toast('Email verified. Linking account…', 'ok');
        await api('auth:linkEmail', { username: username.value.trim(), password: oldPassword.value, email: email.value.trim(), mobile: mobile.value.trim() });
        card('Email linked', 'Your existing POS account is now linked to this verified email. Sign in using the email address.', h('button', { class: 'btn primary', style: { width: '100%' }, onclick: drawSignIn }, 'Continue to sign in'));
      }); } catch (ex) { err.textContent = ex.message; }
    } }, 'Verify & link');
    const form = h('form', { novalidate: true, onsubmit: (e) => e.preventDefault() },
      field('Current username', username), field('Current password', oldPassword),
      field('New email (becomes your login ID)', email), field('Mobile number', mobile),
      field('Verification code', h('div', { class: 'row' }, h('div', { class: 'grow' }, otp), send, verify)), err,
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%' }, onclick: drawSignIn }, 'Back to sign in'));
    card('Link your email', 'Your existing local POS data and account will be preserved. Verify an email to make it your new login ID.', form);
    username.focus();
  }
  function drawEmailRecovery() {
    const err = h('div', { class: 'form-error' });
    const email = inp('email', { type: 'email', required: true, maxlength: 254, autofocus: true });
    const otp = inp('otp', { required: true, maxlength: 6, inputmode: 'numeric' });
    const password = inp('password', { type: 'password', required: true, minlength: 8, maxlength: 128 });
    const confirm = inp('confirm', { type: 'password', required: true, maxlength: 128 });
    const send = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
      err.textContent = '';
      try { await busy(send, async () => { await api('auth:otp:send', { email: email.value.trim(), purpose: 'password_reset' }); toast('Password reset code sent.', 'ok'); }); }
      catch (ex) { err.textContent = ex.message; }
    } }, 'Send OTP');
    const verifyReset = h('button', { class: 'btn primary', type: 'button', style: { width: '100%' }, onclick: async () => {
      err.textContent = '';
      if (password.value !== confirm.value) { err.textContent = 'The new passwords do not match.'; return; }
      try { await busy(verifyReset, async () => {
        await api('auth:otp:verify', { email: email.value.trim(), purpose: 'password_reset', code: otp.value.trim() });
        await api('auth:emailReset', { email: email.value.trim(), password: password.value });
        card('Password reset complete', 'Your password has been changed. You can now sign in with your email and new password.', h('button', { class: 'btn primary', style: { width: '100%' }, onclick: drawSignIn }, 'Back to sign in'));
      }); } catch (ex) { err.textContent = ex.message; }
    } }, 'Verify OTP & reset password');
    const form = h('form', { novalidate: true, onsubmit: (e) => e.preventDefault() },
      field('Verified account email', email),
      field('Verification code', h('div', { class: 'row' }, h('div', { class: 'grow' }, otp), send)),
      field('New password', password, 'At least 8 characters'), field('Confirm new password', confirm), err, verifyReset,
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '8px' }, onclick: drawSignIn }, 'Back to sign in'));
    card('Reset password using email OTP', 'The email must already be linked to your owner account.', form);
    email.focus();
  }
  function drawRecovery() {
    const err = h('div', { class: 'form-error' });
    const username = inp('username', { required: true, maxlength: 254, autofocus: true });
    const code = inp('recoveryCode', { required: true, maxlength: 50, autocomplete: 'off' });
    const password = inp('password', { type: 'password', required: true, minlength: 8, maxlength: 128 });
    const confirm = inp('confirm', { type: 'password', required: true, maxlength: 128 });
    const btn = h('button', { class: 'btn primary lg', type: 'submit', style: { width: '100%' } }, 'Reset password');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (password.value !== confirm.value) { err.textContent = 'The new passwords do not match.'; return; }
      try { await busy(btn, async () => { const result = await api('auth:recover', { username: username.value, recoveryCode: code.value, password: password.value }); showReplacement(result.recoveryCode, 'Password reset complete'); }); }
      catch (ex) { err.textContent = ex.message; }
    } }, field('Owner email / username', username), field('One-time recovery code', code, 'Enter the code saved during setup or your latest code.'),
      field('New password', password, 'At least 8 characters'), field('Confirm new password', confirm), err, btn,
      h('button', { class: 'btn sm', type: 'button', style: { width: '100%', marginTop: '8px' }, onclick: drawSignIn }, 'Back to sign in'));
    card('Recover using offline code', 'This method works without an internet connection.', form);
    username.focus();
  }
  function showReplacement(value, heading) {
    const code = h('div', { class: 'banner', style: { fontSize: '18px', fontWeight: '700', userSelect: 'all', overflowWrap: 'anywhere' } }, value);
    card(heading, 'This is your new one-time recovery code. Save it somewhere private. The previous code has been consumed.', h('div', null, code,
      h('button', { class: 'btn', style: { width: '100%', marginTop: '12px' }, onclick: async () => {
        try { await navigator.clipboard.writeText(value); toast('Recovery code copied', 'ok'); }
        catch (_) { toast('Select and copy the code manually.', 'error'); }
      } }, 'Copy recovery code'),
      h('button', { class: 'btn primary', style: { width: '100%', marginTop: '8px' }, onclick: drawSignIn }, 'Continue to sign in')));
  }
  drawSignIn();
};
