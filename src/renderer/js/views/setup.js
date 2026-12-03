'use strict';
// First-run wizard: store details -> invoice & tax -> owner account.
Views.setup = function renderSetup(root, onDone) {
  const data = { currency_code: 'INR', currency_symbol: '₹', invoice_prefix: 'INV', invoice_footer: 'Thank you for visiting!',
    tax_enabled: false, tax_name: 'GST', tax_rate_pct: '', tax_inclusive: true };
  let step = 0;
  const err = h('div', { class: 'form-error' });

  const steps = [
    { title: 'Your store', render() {
      const logoBox = h('div', { class: 'row', style: { marginBottom: '12px' } });
      const showLogo = () => {
        logoBox.replaceChildren(
          data.logo ? h('img', { class: 'logo-prev', src: data.logo, alt: 'Logo' }) : h('span', { class: 'muted small' }, 'No logo selected (optional)'),
          h('button', { class: 'btn sm', type: 'button', onclick: async () => {
            try { const r = await api('setup:pickLogo'); if (r.logo) { data.logo = r.logo; showLogo(); } } catch (e) { err.textContent = e.message; }
          } }, data.logo ? 'Change logo' : 'Choose logo…'),
          data.logo ? h('button', { class: 'btn sm', type: 'button', onclick: () => { data.logo = ''; showLogo(); } }, 'Remove') : null);
      };
      showLogo();
      return [
        field('Store / business name', inp('store_name', { value: data.store_name, required: true, maxlength: 100, autofocus: true }), null, true),
        field('Owner name', inp('owner_name', { value: data.owner_name, required: true, maxlength: 100 }), null, true),
        field('Store address', h('textarea', { class: 'input', name: 'store_address', maxlength: 300, required: true }, data.store_address || ''), 'Printed on every invoice', true),
        h('div', { class: 'cols c2' },
          field('Phone number', inp('phone', { value: data.phone, required: true, maxlength: 30, inputmode: 'tel' }), null, true),
          field('Email (optional)', inp('email', { value: data.email, type: 'email', maxlength: 120 }))),
        field('GSTIN (optional)', inp('gstin', { value: data.gstin, maxlength: 15, placeholder: '15 characters' })),
        h('div', { class: 'field' }, h('span', null, 'Store logo'), logoBox),
      ];
    } },
    { title: 'Invoices, currency & tax', render() {
      const preset = sel('', [['INR|₹', 'Indian Rupee (₹)'], ['USD|$', 'US Dollar ($)'], ['EUR|€', 'Euro (€)'], ['GBP|£', 'Pound (£)'], ['AED|AED', 'UAE Dirham'], ['custom', 'Other…']], `${data.currency_code}|${data.currency_symbol}`);
      const code = inp('currency_code', { value: data.currency_code, maxlength: 3, required: true });
      const sym = inp('currency_symbol', { value: data.currency_symbol, maxlength: 4, required: true });
      preset.addEventListener('change', () => { if (preset.value !== 'custom') { const [c, s] = preset.value.split('|'); code.value = c; sym.value = s; } });
      const taxFields = h('div', { class: data.tax_enabled ? '' : 'hidden' },
        h('div', { class: 'cols c3' },
          field('Tax name', inp('tax_name', { value: data.tax_name, maxlength: 20 })),
          field('Rate (%)', inp('tax_rate_pct', { value: data.tax_rate_pct, inputmode: 'decimal', placeholder: 'e.g. 5' })),
          field('Prices are', sel('tax_inclusive', [['1', 'Tax inclusive'], ['0', 'Tax extra']], data.tax_inclusive ? '1' : '0'))));
      const taxChk = chk('tax_enabled', 'Charge tax on bills', data.tax_enabled);
      taxChk.querySelector('input').addEventListener('change', (e) => taxFields.classList.toggle('hidden', !e.target.checked));
      return [
        field('Currency', preset),
        h('div', { class: 'cols c2' }, field('Currency code', code), field('Currency symbol', sym)),
        h('div', { class: 'cols c2' },
          field('Invoice prefix', inp('invoice_prefix', { value: data.invoice_prefix, maxlength: 10 }), 'e.g. INV → INV-000001'),
          h('span')),
        field('Invoice footer message', h('textarea', { class: 'input', name: 'invoice_footer', maxlength: 200 }, data.invoice_footer || '')),
        taxChk, taxFields,
      ];
    } },
    { title: 'Owner account & email verification', render() {
      const email = inp('owner_email', { value: data.owner_email, type: 'email', required: true, maxlength: 254, autofocus: true });
      const mobile = inp('owner_mobile', { value: data.owner_mobile, required: true, maxlength: 20, inputmode: 'tel' });
      const apiUrl = inp('auth_api_url', { value: data.auth_api_url, required: true, maxlength: 300, placeholder: 'https://your-worker.workers.dev' });
      const otp = inp('otp', { required: true, maxlength: 6, inputmode: 'numeric', placeholder: '6-digit code' });
      const send = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        err.textContent = '';
        try {
          data.owner_email = email.value.trim().toLowerCase(); data.auth_api_url = apiUrl.value.trim();
          await busy(send, async () => { await api('auth:otp:send', { apiUrl: data.auth_api_url, email: data.owner_email, purpose: 'signup' }); toast('Verification code sent. Check your inbox.', 'ok'); });
        } catch (ex) { err.textContent = ex.message; }
      } }, 'Send OTP');
      const verify = h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        err.textContent = '';
        try {
          data.owner_email = email.value.trim().toLowerCase(); data.auth_api_url = apiUrl.value.trim();
          await busy(verify, async () => { await api('auth:otp:verify', { apiUrl: data.auth_api_url, email: data.owner_email, purpose: 'signup', code: otp.value.trim() }); data.emailVerified = true; toast('Email verified successfully.', 'ok'); verify.textContent = 'Verified'; verify.disabled = true; });
        } catch (ex) { err.textContent = ex.message; }
      } }, 'Verify code');
      email.addEventListener('input', () => { data.emailVerified = false; verify.disabled = false; verify.textContent = 'Verify code'; });
      return [
        h('p', { class: 'muted' }, 'This account has full access. Your verified email becomes your login ID.'),
        field('Owner email (login ID)', email, null, true),
        field('Mobile number', mobile, null, true),
        field('Email OTP service HTTPS URL', apiUrl, 'You will configure this free service using the setup guide in the repository.', true),
        field('Verification code', h('div', { class: 'row' }, h('div', { class: 'grow' }, otp), send, verify)),
        h('div', { class: 'cols c2' },
          field('Password', inp('password', { type: 'password', required: true, minlength: 8, maxlength: 128 }), 'At least 8 characters', true),
          field('Confirm password', inp('password2', { type: 'password', required: true, maxlength: 128 }), null, true)),
      ];
    } },
  ];

  const form = h('form', { novalidate: true });
  const bar = h('div', { class: 'steps' });
  const back = h('button', { class: 'btn', type: 'button', onclick: () => { Object.assign(data, read()); step--; draw(); } }, 'Back');
  const next = h('button', { class: 'btn primary', type: 'submit' }, 'Next');

  function read() {
    const v = collect(form);
    if ('tax_inclusive' in v) v.tax_inclusive = v.tax_inclusive === '1';
    return v;
  }

  function draw() {
    err.textContent = '';
    bar.replaceChildren(...steps.map((_, i) => h('span', { class: i <= step ? 'on' : '' })));
    form.replaceChildren(h('h2', { style: { marginBottom: '12px' } }, `Step ${step + 1} of ${steps.length} — ${steps[step].title}`), ...steps[step].render(), err,
      h('div', { class: 'row spread', style: { marginTop: '8px' } }, step > 0 ? back : h('span'), next));
    next.textContent = step === steps.length - 1 ? 'Finish setup' : 'Next';
    form.append(); const f = form.querySelector('[autofocus]'); if (f) f.focus();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    Object.assign(data, read());
    const need = (k, label) => { if (!String(data[k] || '').trim()) throw new Error(`${label} is required.`); };
    try {
      if (step === 0) { need('store_name', 'Store name'); need('owner_name', 'Owner name'); need('store_address', 'Store address'); need('phone', 'Phone number'); }
      if (step === 1) {
        need('currency_code', 'Currency code'); need('currency_symbol', 'Currency symbol');
        if (data.tax_enabled && !Money.parsePercent(data.tax_rate_pct)) throw new Error('Enter a tax rate between 0 and 100 (for example 5).');
      }
      if (step < steps.length - 1) { step++; draw(); return; }
      need('owner_email', 'Owner email');\n      need('owner_mobile', 'Mobile number');\n      need('auth_api_url', 'Email OTP service URL');\n      if (!data.emailVerified) throw new Error('Verify your owner email address before finishing setup.');\n      data.username = data.owner_email;
      if ((data.password || '').length < 8) throw new Error('Password must be at least 8 characters.');
      if (data.password !== data.password2) throw new Error('Passwords do not match.');
      await busy(next, async () => {
        const r = await api('setup:complete', data);
        data.password = data.password2 = '';
        const code = h('div', { class: 'banner', style: { fontSize: '18px', fontWeight: '700', userSelect: 'all', overflowWrap: 'anywhere', margin: '16px 0' } }, r.recoveryCode);
        root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card setup-card' },
          h('h1', null, 'Save your recovery code'), 
          h('p', { class: 'muted' }, 'This code is the only way to reset the owner password if you forget it. It is shown only once. Keep it somewhere private and do not share it.'),
          code,
          h('button', { class: 'btn', style: { width: '100%' }, onclick: async () => {
            try { await navigator.clipboard.writeText(r.recoveryCode); toast('Recovery code copied', 'ok'); }
            catch (_) { toast('Select and copy the code manually.', 'error'); }
          } }, 'Copy recovery code'),
          h('button', { class: 'btn primary', style: { width: '100%', marginTop: '8px' }, onclick: () => onDone({ user: r.user, settings: r.settings }) }, 'I have saved it — continue'))));
      });
    } catch (ex) { err.textContent = ex.message; }
  });

  root.replaceChildren(h('div', { class: 'center-page' }, h('div', { class: 'card setup-card' },
    h('h1', null, 'Welcome to Small Business POS'), h('p', { class: 'muted', style: { margin: '2px 0 0' } }, 'Let’s set up your store. This takes about a minute.'), bar, form)));
  draw();
};
