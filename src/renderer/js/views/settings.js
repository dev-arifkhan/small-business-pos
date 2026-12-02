'use strict';
Views.settings = {
  title: 'Settings', roles: ['owner'],
  async render(root) {
    let S = await api('settings:get');
    let tab = 'store';
    const tabs = h('div', { class: 'tabs' }); const area = h('div', { style: { maxWidth: '820px' } });
    const TABS = [['store', 'Store details'], ['receipt', 'Invoice & receipt'], ['tax', 'Tax & currency'], ['rules', 'Sales rules'], ['users', 'Users'], ['backup', 'Backup & restore'], ['prefs', 'Preferences']];

    function drawTabs() { tabs.replaceChildren(...TABS.map(([k, l]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; draw(); } }, l))); }
    async function draw() { drawTabs(); area.replaceChildren(); try { await VIEWS[tab](); } catch (e) { toastError(e); } }

    // Generic settings form: builds, validates on the server, saves.
    function saveForm(children, transform) {
      const err = h('div', { class: 'form-error' });
      const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Save changes');
      const form = h('form', { novalidate: true, class: 'card', onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        await busy(btn, async () => {
          try { let v = collect(form); if (transform) v = transform(v); S = { ...S, ...(await api('settings:update', v)), logo: S.logo };
            await App.refreshSettings(); toast('Settings saved', 'ok'); } catch (ex) { err.textContent = ex.message; }
        });
      } }, children, err, btn);
      area.append(form); return form;
    }

    const VIEWS = {
      async store() {
        const logoRow = h('div', { class: 'row', style: { marginBottom: '12px' } });
        const showLogo = () => logoRow.replaceChildren(S.logo ? h('img', { class: 'logo-prev', src: S.logo, alt: 'Store logo' }) : h('span', { class: 'muted small' }, 'No logo'),
          h('button', { class: 'btn sm', type: 'button', onclick: async () => { try { const r = await api('settings:pickLogo'); S.logo = r.logo; showLogo(); toast('Logo updated', 'ok'); } catch (e) { toastError(e); } } }, S.logo ? 'Change…' : 'Choose logo…'),
          S.logo ? h('button', { class: 'btn sm danger', type: 'button', onclick: async () => { await api('settings:clearLogo'); S.logo = ''; showLogo(); } }, 'Remove') : null);
        showLogo();
        saveForm([
          h('h3', null, 'Store details'), h('p', { class: 'muted small' }, 'These appear on every invoice.'),
          field('Store / business name', inp('store_name', { value: S.store_name, maxlength: 100, required: true }), null, true),
          h('div', { class: 'cols c2' }, field('Owner name', inp('owner_name', { value: S.owner_name, maxlength: 100 }), null, true), field('Phone', inp('phone', { value: S.phone, maxlength: 30 }), null, true)),
          field('Address', h('textarea', { class: 'input', name: 'store_address', maxlength: 300 }, S.store_address), null, true),
          h('div', { class: 'cols c2' }, field('Email (optional)', inp('email', { value: S.email, maxlength: 120 })), field('GSTIN (optional)', inp('gstin', { value: S.gstin, maxlength: 15 }))),
          h('div', { class: 'field' }, h('span', null, 'Logo'), logoRow)]);
      },
      async receipt() {
        saveForm([
          h('h3', null, 'Invoice & receipt'),
          h('div', { class: 'cols c2' }, field('Invoice prefix', inp('invoice_prefix', { value: S.invoice_prefix, maxlength: 10 }), 'Next number continues automatically'),
            field('Paper / receipt width', sel('receipt_width', [['80', 'Thermal 80 mm'], ['58', 'Thermal 58 mm'], ['a4', 'A4 / standard printer']], S.receipt_width))),
          field('Header note (optional)', inp('receipt_header_note', { value: S.receipt_header_note, maxlength: 100 }), 'Shown under the store details'),
          field('Footer message', h('textarea', { class: 'input', name: 'invoice_footer', maxlength: 200 }, S.invoice_footer)),
          h('div', { class: 'cols c2' }, field('Text size', sel('receipt_font', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], S.receipt_font)), h('span')),
          chk('receipt_show_logo', 'Print the store logo', S.receipt_show_logo), chk('receipt_show_code', 'Print product codes', S.receipt_show_code)]);
      },
      async tax() {
        const preset = sel('', [['', 'Quick pick…'], ['INR|₹', 'INR ₹'], ['USD|$', 'USD $'], ['EUR|€', 'EUR €'], ['GBP|£', 'GBP £']], '');
        const code = inp('currency_code', { value: S.currency_code, maxlength: 3 }); const sym = inp('currency_symbol', { value: S.currency_symbol, maxlength: 4 });
        preset.addEventListener('change', () => { if (preset.value) { const [c, s] = preset.value.split('|'); code.value = c; sym.value = s; } });
        saveForm([h('h3', null, 'Currency'), h('div', { class: 'cols c3' }, field('Quick pick', preset), field('Code', code), field('Symbol', sym)),
          h('h3', { style: { marginTop: '8px' } }, 'Tax'), chk('tax_enabled', 'Charge tax on bills', S.tax_enabled),
          h('div', { class: 'cols c3' }, field('Tax name', inp('tax_name', { value: S.tax_name, maxlength: 20 })), field('Rate (%)', inp('tax_rate_pct', { value: S.tax_rate_pct, inputmode: 'decimal' })),
            field('Product prices are', sel('tax_inclusive', [['1', 'Tax inclusive'], ['0', 'Tax extra']], S.tax_inclusive ? '1' : '0'))),
          h('p', { class: 'muted small' }, 'Changing tax settings affects new sales only; past invoices keep the tax they were issued with.')],
          (v) => ({ ...v, tax_inclusive: v.tax_inclusive === '1' }));
      },
      async rules() {
        saveForm([h('h3', null, 'Sales rules'),
          chk('offers_enabled', 'Apply offers automatically at billing', S.offers_enabled),
          chk('allow_discount_stacking', 'Allow discounts to stack (item offers + bill discounts together)', S.allow_discount_stacking),
          chk('allow_negative_stock', 'Allow selling more than the stock available (negative inventory)', S.allow_negative_stock),
          field('Cashier manual-discount limit (% of bill)', inp('cashier_max_discount_pct', { value: S.cashier_max_discount_pct, inputmode: 'numeric' }), 'Cashiers cannot give manual discounts above this. Owners are not limited.')]);
      },
      async users() {
        const tbody = h('tbody');
        async function load() {
          const users = await api('users:list');
          tbody.replaceChildren(...users.map((u) => h('tr', null, h('td', null, h('b', null, u.display_name)), h('td', null, u.username), h('td', null, chip(u.role === 'owner' ? 'Owner' : 'Cashier', u.role === 'owner' ? 'ok' : '')),
            h('td', null, u.active ? chip('Active', 'ok') : chip('Disabled', 'bad')),
            h('td', { class: 'act' }, h('button', { class: 'btn sm', onclick: () => editUser(u) }, 'Edit'), ' ', h('button', { class: 'btn sm', onclick: () => resetPw(u) }, 'Reset password')))));
        }
        function editUser(u) {
          const isNew = !u; u = u || { username: '', display_name: '', role: 'cashier', active: 1 };
          const form = h('form', { id: 'user-form', novalidate: true },
            field('Display name', inp('display_name', { value: u.display_name, maxlength: 60, autofocus: true }), null, true),
            field('Username', inp('username', { value: u.username, maxlength: 30, disabled: !isNew }), isNew ? 'Letters, digits, dot, dash, underscore' : 'Cannot be changed', true),
            field('Role', sel('role', [['cashier', 'Cashier — billing and own sales only'], ['owner', 'Owner — full access']], u.role)),
            isNew ? field('Password', inp('password', { type: 'password', minlength: 8, maxlength: 128 }), 'At least 8 characters', true) : null,
            chk('active', 'Account is active', !!u.active), h('div', { class: 'form-error' }));
          const m = openModal({ title: isNew ? 'Add user' : 'Edit user', body: form, width: '460px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Save', kind: 'primary', submit: 'user-form' }] });
          form.addEventListener('submit', async (e) => { e.preventDefault(); await busy(m.el.querySelector('button[type=submit]'), async () => {
            try { const v = collect(form); await api('users:save', { ...v, username: isNew ? v.username : u.username, id: u.id }); m.close(); toast('User saved', 'ok'); load(); } catch (ex) { m.setError(ex.message); } }); });
        }
        function resetPw(u) {
          const form = h('form', { id: 'pw-form', novalidate: true }, h('p', { style: { marginTop: 0 } }, `Set a new password for ${u.display_name} (${u.username}).`),
            field('New password', inp('password', { type: 'password', minlength: 8, maxlength: 128, autofocus: true }), 'At least 8 characters', true), h('div', { class: 'form-error' }));
          const m = openModal({ title: 'Reset password', body: form, width: '420px', actions: [{ label: 'Cancel', onClick: (mm) => mm.close() }, { label: 'Set password', kind: 'primary', submit: 'pw-form' }] });
          form.addEventListener('submit', async (e) => { e.preventDefault(); await busy(m.el.querySelector('button[type=submit]'), async () => {
            try { await api('users:resetPassword', { id: u.id, password: form.querySelector('[name=password]').value }); m.close(); toast('Password updated', 'ok'); } catch (ex) { m.setError(ex.message); } }); });
        }
        area.append(h('div', { class: 'page-head' }, h('h3', null, 'Users'), h('button', { class: 'btn primary', onclick: () => editUser(null) }, '＋ Add user')),
          h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Name', 'Username', 'Role', 'Status', ''].map((t) => h('th', null, t)))), tbody)));
        await load();
      },
      async backup() {
        const info = await api('backup:list'); const files = h('tbody');
        const drawFiles = (b) => files.replaceChildren(...(b.files.length ? b.files.map((f) => h('tr', null, h('td', null, f.name), h('td', null, fmtDateTime(f.mtime)), h('td', { class: 'num' }, `${(f.size / 1024).toFixed(0)} KB`),
          h('td', { class: 'act' }, h('button', { class: 'btn sm danger', onclick: () => restore(f.name) }, 'Restore')))) : [emptyRow(4, 'No backups in this folder yet.')]));
        const dirEl = h('code', null, info.dir);
        const run = (fn) => (e) => busy(e.currentTarget, async () => { try { await fn(); } catch (ex) { toastError(ex); } });
        const restore = async (name) => {
          try { const r = await api('backup:restore', { name }); if (r) { alert('Restore complete. A safety copy of your previous data was saved as ' + r.safetyBackup + '. You will now be signed out.'); location.reload(); } } catch (e) { toastError(e); }
        };
        area.append(h('div', { class: 'card', style: { marginBottom: '14px' } }, h('h3', null, 'Back up your data'),
          h('p', { class: 'muted' }, ['Backups are saved in: ', dirEl]),
          S.last_backup_error ? h('div', { class: 'banner bad' }, `Last automatic backup failed: ${S.last_backup_error.replace(/^\S+ — /, '')}`) : null,
          S.last_auto_backup ? h('p', { class: 'small muted' }, `Last automatic backup: ${fmtDateTime(S.last_auto_backup)}`) : null,
          h('div', { class: 'row wrap' },
            h('button', { class: 'btn primary', onclick: run(async () => { const r = await api('backup:run'); toast(`Backup saved: ${r.name}`, 'ok'); drawFiles(await api('backup:list')); }) }, 'Back up now'),
            h('button', { class: 'btn', onclick: run(async () => { const r = await api('backup:runCustom'); if (r) toast(`Backup saved: ${r.path}`, 'ok'); }) }, 'Back up to another folder…'),
            h('button', { class: 'btn', onclick: run(async () => { const b = await api('backup:chooseDir'); if (b) { dirEl.textContent = b.dir; drawFiles(b); toast('Backup folder changed', 'ok'); } }) }, 'Change backup folder…'),
            S.backup_dir ? h('button', { class: 'btn', onclick: run(async () => { const b = await api('backup:resetDir'); dirEl.textContent = b.dir; drawFiles(b); S.backup_dir = ''; }) }, 'Use default folder') : null)),
          h('div', { class: 'card', style: { marginBottom: '14px' } }, h('h3', null, 'Automatic backups')));
        saveForm([chk('auto_backup_enabled', 'Back up automatically once a day (when the app is open)', S.auto_backup_enabled),
          field('Automatic backups to keep', inp('backup_retention', { value: S.backup_retention, inputmode: 'numeric' }), 'Older automatic backups are removed. Manual backups are never deleted.')]);
        area.append(h('div', { class: 'card', style: { marginTop: '14px' } }, h('h3', null, 'Restore'),
          h('div', { class: 'banner' }, 'Restoring replaces ALL current data with the backup. A safety copy of today’s data is made first, and you are signed out afterwards.'),
          h('div', { class: 'table-wrap', style: { marginBottom: '10px' } }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['File', 'Created', 'Size', ''].map((t, i) => h('th', { class: i === 2 ? 'num' : '' }, t)))), files)),
          h('button', { class: 'btn danger', onclick: run(async () => { const r = await api('backup:restoreFile'); if (r) { alert('Restore complete. You will now be signed out.'); location.reload(); } }) }, 'Restore from a file…')));
        drawFiles(info);
      },
      async prefs() {
        let printers = []; try { printers = await api('printers:list'); } catch (_) { /* ignore */ }
        const info = await api('app:info');
        saveForm([h('h3', null, 'Printing'),
          field('Printer', sel('printer_name', [['', 'Windows default printer'], ...printers.map((p) => [p.name, p.name + (p.isDefault ? ' (default)' : '')])], S.printer_name), 'Choose your thermal printer here if it is not the default'),
          chk('print_silent', 'Print without showing the Windows print dialog', S.print_silent), chk('auto_print', 'Print the receipt automatically after each sale', S.auto_print),
          h('h3', { style: { marginTop: '8px' } }, 'Security'),
          field('Sign out automatically after (minutes, 0 = never)', inp('idle_logout_min', { value: S.idle_logout_min, inputmode: 'numeric' }))]);
        const recoveryCard = h('div', { class: 'card', style: { marginTop: '14px' } },
          h('h3', null, 'Owner account recovery'),
          h('p', { class: 'muted' }, 'Create a new one-time recovery code if you have lost the code saved during setup. Creating a new code immediately invalidates the previous one.'),
          field('Confirm your current owner password', inp('recovery_current_password', { type: 'password', maxlength: 128, autocomplete: 'current-password' })),
          h('div', { class: 'form-error' }),
          h('button', { class: 'btn', type: 'button', onclick: async (e) => {
            const input = recoveryCard.querySelector('[name=recovery_current_password]');
            const error = recoveryCard.querySelector('.form-error');
            error.textContent = '';
            try {
              const result = await busy(e.currentTarget, () => api('auth:rotateRecoveryCode', { currentPassword: input.value }));
              const code = result.recoveryCode;
              const display = h('div', { class: 'banner', style: { marginTop: '12px', fontSize: '18px', fontWeight: '700', userSelect: 'all', overflowWrap: 'anywhere' } }, code);
              const actions = h('div', { class: 'row wrap' },
                h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(code); toast('Recovery code copied', 'ok'); } catch (_) { toast('Select and copy the code manually.', 'error'); } } }, 'Copy code'),
                h('button', { class: 'btn', onclick: () => { display.remove(); actions.remove(); } }, 'Hide code'));
              recoveryCard.append(display, actions);
              input.value = '';
              toast('New recovery code created. Save it now.', 'ok');
            } catch (ex) { error.textContent = ex.message; }
          } }, 'Generate new recovery code'));
        area.append(recoveryCard);
        area.append(h('div', { class: 'card', style: { marginTop: '14px' } }, h('h3', null, 'About'), h('dl', { class: 'kv' },
          h('dt', null, 'Version'), h('dd', null, info.version), h('dt', null, 'Data folder'), h('dd', null, info.dataDir), h('dt', null, 'Database file'), h('dd', null, info.dbPath))));
      },
    };

    root.replaceChildren(h('div', { class: 'page-head' }, h('h1', null, 'Settings')), tabs, area);
    draw();
  },
};
